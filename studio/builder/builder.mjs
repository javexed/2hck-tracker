#!/usr/bin/env node
// The studio's builder. Runs on the home network: it reaches out to the studio
// for requests (the studio never reaches in), has Claude change the code in a
// sandbox, builds and tests the result in another, puts it on the preview copy,
// and publishes to the real tracker when someone in the studio asks.
//
// What is trusted and what is not:
//   - this file, and the deploy commands in the configuration, are trusted;
//   - what people type in the studio, and everything the agent writes, are not.
//     The agent has file tools only, inside a container holding one clone of the
//     repository. Its code first runs in a container whose only network is a
//     test database, then on the preview copy (made-up names), and on the real
//     tracker only after someone publishes.
// Configuration: ~/.config/tracker-studio/builder.env (see builder.env.example).
import { execFile, spawn } from 'node:child_process'
import { readFile, writeFile, appendFile, mkdir, access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const CONF_DIR = process.env.STUDIO_CONF || join(homedir(), '.config/tracker-studio')
const conf = Object.fromEntries((await readFile(join(CONF_DIR, 'builder.env'), 'utf8')).split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
const need = (k) => conf[k] || (console.error(`${k} is not set in builder.env`), process.exit(1))
const SSH = need('SSH').split(' ')                 // e.g. "-J root@pve root@ct"
const REMOTE = need('REMOTE')                      // the forge's clone address
const STATE = conf.STATE_DIR || join(homedir(), '.local/share/tracker-studio')
const REPO = join(STATE, 'repo')
// This file, the brief and the sandbox's Dockerfile are used from where they were installed, never from the clone the agent can write to.
const HERE = dirname(fileURLToPath(import.meta.url))
const IMAGE = 'tracker-builder'
const NET = 'tracker-gate'
const ALLOWED = /^(shared\/src\/|server\/src\/|server\/migrations\/|server\/test\/|web\/src\/|web\/public\/|web\/index\.html$)/
const secret = async (name) => (await readFile(join(CONF_DIR, name), 'utf8')).trim()
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** A command with its output, never throwing: { ok, out }. */
function sh(cmd, args, { cwd, input, env, timeout = 20 * 60_000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: env ? { ...process.env, ...env } : process.env })
    let out = ''
    const t = setTimeout(() => p.kill('SIGKILL'), timeout)
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => { clearTimeout(t); resolve({ ok: code === 0, out }) })
    p.on('error', (e) => { clearTimeout(t); resolve({ ok: false, out: String(e) }) })
    if (input !== undefined) p.stdin.end(input); else p.stdin.end()
  })
}
const git = (...args) => sh('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: REPO })
const must = async (what, r) => { const x = await r; if (!x.ok) throw new Error(`${what}: ${x.out.slice(-1500)}`); return x.out }

// ---- the studio, over ssh to the container it runs in ----
async function studio(method, path, body) {
  const token = await secret('builder-token')
  const script = `curl -sS -m 20 -X ${method} -H "authorization: Bearer $(cat)" -H 'content-type: application/json' ${body ? `--data-binary ${JSON.stringify(JSON.stringify(body)).replace(/\$/g, '\\$').replace(/`/g, '\\`')}` : ''} http://127.0.0.1:3101${path}`
  const r = await sh('ssh', [...SSH, script], { input: token, timeout: 40_000 })
  if (!r.ok) throw new Error(`studio unreachable: ${r.out.slice(-300)}`)
  return JSON.parse(r.out)
}
const tell = async (r, fields) => {
  if (fields.reply && ['answered', 'preview', 'failed'].includes(fields.status)) await remember(r, fields).catch((e) => log('memory:', e.message))
  return studio('POST', `/requests/${r.id}`, { ...fields, seen: r.messages.filter((m) => m.from === 'person').length })
}

// ---- memory ----
// Each request is its own conversation, so a new one would know nothing of the last. A short record of every
// finished request (who asked what, what was answered, how it ended) is kept here and shown to the next ones.
const HISTORY = join(STATE, 'history.jsonl')
async function remember(r, fields) {
  const asked = r.messages.filter((m) => m.from === 'person')
  const entry = { id: r.id, at: new Date().toISOString().slice(0, 10), by: (asked[0]?.by || '').split('@')[0], page: r.page || '/', asked: asked.map((m) => m.text).join('\n').slice(0, 700), reply: String(fields.reply).slice(0, 900), status: fields.status }
  await appendFile(HISTORY, JSON.stringify(entry) + '\n', { mode: 0o600 })
}
/** The latest word on each earlier request, newest last, within a size that leaves room for the work. */
async function earlier(exceptId) {
  const lines = (await readFile(HISTORY, 'utf8').catch(() => '')).split('\n').filter(Boolean)
  const last = new Map()
  for (const l of lines) { try { const e = JSON.parse(l); if (e.id !== exceptId) { last.delete(e.id); last.set(e.id, e) } } catch { /* a torn line */ } }
  const out = []
  let size = 0
  for (const e of [...last.values()].reverse()) {
    const text = `#${e.id} (${e.at}, ${e.by}, on ${e.page}; ${e.status === 'preview' ? 'built' : e.status === 'answered' ? 'answered, nothing changed' : 'not built'})\nAsked: ${e.asked}\nAnswer: ${e.reply}`
    if (size + text.length > 14000 || out.length >= 40) break
    out.unshift(text); size += text.length
  }
  return out.join('\n\n')
}

/** The pictures attached to a request, fetched to a folder the agent may read (and nothing else may see). */
async function pictures(r) {
  const names = r.messages.flatMap((m) => m.images || []).filter((n) => /^[0-9a-f]{24}\.(png|jpg|gif|webp)$/.test(n))
  const dir = join(STATE, 'attachments', String(r.id))
  await mkdir(dir, { recursive: true, mode: 0o755 })
  const token = await secret('builder-token')
  for (const n of names) {
    try { await access(join(dir, n)); continue } catch {}
    const got = await run('ssh', [...SSH, `curl -sSf -m 60 -H "authorization: Bearer ${token.replace(/[^A-Za-z0-9]/g, '')}" http://127.0.0.1:3101/images/${n} | base64 -w0`], { maxBuffer: 20_000_000 }).catch(() => null)
    if (got?.stdout) await writeFile(join(dir, n), Buffer.from(got.stdout, 'base64'), { mode: 0o644 })
  }
  return { dir, names }
}

// ---- the repository: a clone of its own, on the branch "studio" ----
async function prepare() {
  await mkdir(STATE, { recursive: true })
  try { await access(join(REPO, '.git')) } catch {
    await must('clone', sh('git', ['clone', '-q', REMOTE, REPO], { env: gitEnv }))
    await must('identity', git('config', 'user.name', 'Studio builder')); await must('identity', git('config', 'user.email', 'studio-builder@localhost'))
  }
  // pnpm keeps its store in the tree it installs into: not part of any change.
  await writeFile(join(REPO, '.git/info/exclude'), '.pnpm-store/\n')
  await sync()
  await must('image', sh('docker', ['build', '-q', '-t', IMAGE, HERE], { timeout: 15 * 60_000 }))
  if (!(await sh('docker', ['network', 'inspect', NET])).ok) await must('network', sh('docker', ['network', 'create', '--internal', NET]))
  if (!(await sh('docker', ['inspect', 'tracker-gate-db'])).ok)
    await must('test database', sh('docker', ['run', '-d', '--name', 'tracker-gate-db', '--network', NET, '--restart', 'unless-stopped', '-e', 'POSTGRES_USER=tracker', '-e', 'POSTGRES_PASSWORD=gate', '-e', 'POSTGRES_DB=tracker', '--tmpfs', '/var/lib/postgresql/data', 'postgres:17']))
  else await sh('docker', ['start', 'tracker-gate-db'])
}
const gitEnv = conf.GIT_ASKPASS ? { GIT_ASKPASS: conf.GIT_ASKPASS, GIT_TERMINAL_PROMPT: '0' } : { GIT_TERMINAL_PROMPT: '0' }
/** Bring in what was published by other means: "studio" is always main plus the unpublished requests. */
async function sync() {
  await must('fetch', sh('git', ['fetch', '-q', 'origin', 'main'], { cwd: REPO, env: gitEnv }))
  if (!(await git('rev-parse', '--verify', '-q', 'studio')).ok) await must('branch', git('checkout', '-q', '-B', 'studio', 'origin/main'))
  await must('checkout', git('checkout', '-q', 'studio'))
  await must('clean', git('reset', '-q', '--hard')); await must('clean', git('clean', '-qfd', '--', ...['shared', 'server', 'web']))
  const behind = (await must('behind', git('rev-list', '--count', 'studio..origin/main'))).trim()
  if (behind !== '0') {
    const m = await git('merge', '-q', '--no-edit', 'origin/main')
    if (!m.ok) { await git('merge', '--abort'); throw new Error('The preview no longer fits the published tracker (a conflict). Drop the unpublished requests and ask again.') }
  }
}
const head = async () => (await must('head', git('rev-parse', 'HEAD'))).trim()
/** When the tracker was published by other means, the preview follows: it always has everything the tracker has. */
let looked = 0
async function follow() {
  if (Date.now() - looked < 60_000) return
  looked = Date.now()
  await sync()
  // Compared with what was last put on the preview, not with the branch: a sync elsewhere (at start, say) deploys nothing.
  const on = await readFile(join(STATE, 'preview-commit'), 'utf8').catch(() => '')
  if (on.trim() === (await head())) return
  await deploy('preview', 'studio')
  log(`the preview now has what was published (${(await head()).slice(0, 7)})`)
}

// ---- the sandboxes ----
// The repository without its .git: nothing run in a sandbox can plant a hook or a setting that git would later act on out here.
const mounts = ['-v', `${REPO}:/work`, '--tmpfs', '/work/.git:uid=1000,gid=1000', '-w', '/work']
/** Install what the lock file names (with the network), then build and test with only the test database in reach. */
async function gate() {
  const install = await sh('docker', ['run', '--rm', ...mounts, IMAGE, 'pnpm', 'install', '--frozen-lockfile', '--prefer-offline'], { timeout: 15 * 60_000 })
  if (!install.ok) return { ok: false, out: install.out.slice(-3000) }
  const test = await sh('docker', ['run', '--rm', '--network', NET, '-e', 'TEST_DATABASE_URL=postgres://tracker:gate@tracker-gate-db:5432/tracker', '-e', 'CI=1', ...mounts, IMAGE, 'sh', '-c', 'pnpm build 2>&1 && pnpm test 2>&1 && pnpm --filter web exec vitest run 2>&1'], { timeout: 20 * 60_000 })
  return { ok: test.ok, out: test.out.replace(/\x1b\[[0-9;]*m/g, '').slice(-6000) }
}
/** Claude, with file tools only, in a container that holds the repository and nothing else of this machine. */
async function agent(prompt, session, attachments) {
  try { await access(join(CONF_DIR, 'claude-token')) } catch { return { ok: false, text: 'The builder has no Claude sign-in yet, so nothing can be built. (Run "claude setup-token" and save the token as claude-token beside builder.env.)', session } }
  const home = join(STATE, 'agent-home')
  await mkdir(home, { recursive: true })
  const args = ['run', '--rm', '-i', ...mounts, ...(attachments ? ['-v', `${attachments}:/attachments:ro`] : []), '-v', `${home}:/home/node`, '-e', 'CLAUDE_CODE_OAUTH_TOKEN', '-e', 'HOME=/home/node', IMAGE,
    'claude', '-p', '--output-format', 'json', '--tools', 'Read,Edit,Write,Glob,Grep', '--permission-mode', 'acceptEdits', '--strict-mcp-config',
    '--append-system-prompt', await readFile(join(HERE, 'BRIEF.md'), 'utf8'), ...(conf.MODEL ? ['--model', conf.MODEL] : []), ...(session ? ['--resume', session] : []), ...(attachments ? ['--add-dir', '/attachments'] : [])]
  const r = await sh('docker', args, { input: prompt, env: { CLAUDE_CODE_OAUTH_TOKEN: await secret('claude-token') }, timeout: 30 * 60_000 })
  try {
    const j = JSON.parse(r.out.slice(r.out.indexOf('{')))
    return { ok: !j.is_error, text: String(j.result ?? '').trim(), session: j.session_id }
  } catch { return { ok: false, text: `The builder could not run Claude: ${r.out.slice(-400)}`, session } }
}

// ---- putting a build somewhere (commands from the configuration) ----
async function deploy(which, ref) {
  const cmd = need(which === 'preview' ? 'DEPLOY_PREVIEW' : 'DEPLOY_LIVE')
  const r = await sh('sh', ['-c', `git archive --format=tar ${ref} | ssh ${SSH.map((a) => `'${a}'`).join(' ')} ${JSON.stringify(cmd)}`], { cwd: REPO, timeout: 25 * 60_000 })
  if (!r.ok) throw new Error(`could not deploy to the ${which}: ${r.out.slice(-800)}`)
  if (which === 'preview') await writeFile(join(STATE, 'preview-commit'), (await must('rev-parse', git('rev-parse', ref))).trim())
}

// ---- one request ----
async function asPrompt(r, extra = '') {
  const before = await earlier(r.id)
  // Background only: what was asked and answered before. It is a record to draw on, not a list of things to do.
  const memory = before ? `<earlier-requests>\n${before}\n</earlier-requests>\n\n` : ''
  const pics = (m) => ((m.images || []).length ? `\n(Attached pictures, to look at with the Read tool: ${m.images.map((n) => `/attachments/${n}`).join(', ')})` : '')
  const said = r.messages.map((m) => (m.from === 'person' ? `${m.by.split('@')[0]} wrote:\n${m.text}${pics(m)}` : `You answered:\n${m.text}`)).join('\n\n')
  return `${memory}Request #${r.id}, made while looking at the page ${r.page || '/'} of the tracker.\n\n<request>\n${said}\n</request>${extra}`
}
async function build(r) {
  log(`request ${r.id}: building`)
  await tell(r, { status: 'building' })
  await sync()
  const before = await head()
  const undo = async () => { await git('reset', '-q', '--hard', before); await git('clean', '-qfd') }
  const pics = await pictures(r)
  const attached = pics.names.length ? pics.dir : undefined
  let a = await agent(await asPrompt(r), r.session, attached)
  let problem = ''
  for (let round = 0; a.ok && round < 3; round++) {
    const changed = (await must('status', git('status', '--porcelain', '-uall'))).split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''))
    if (!changed.length) return tell(r, { status: 'answered', reply: a.text || 'Nothing was changed.', session: a.session })
    const outside = changed.filter((f) => !ALLOWED.test(f))
    if (outside.length) problem = `These files may not be changed here: ${outside.join(', ')}. Put them back as they were.`
    else {
      const g = await gate()
      // The tests ran the agent's own code with the tree writable: what is there now is checked again before anything is kept.
      const after = (await must('status', git('status', '--porcelain', '-uall'))).split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''))
      if (after.some((f) => !ALLOWED.test(f))) { await undo(); return tell(r, { status: 'failed', reply: 'The change touched files outside the app while it was being tested, so it was thrown away.', session: a.session }) }
      if (g.ok) {
        await must('stage', git('add', '-A'))
        if (conf.LEAK_SCAN) { const scan = await sh('sh', ['-c', conf.LEAK_SCAN], { cwd: REPO }); if (!scan.ok) { await undo(); return tell(r, { status: 'failed', reply: 'The change was stopped by the check for private details in the code. Ask in other words.', session: a.session }) } }
        const first = r.messages.find((m) => m.from === 'person')
        await must('commit', git('commit', '-q', '-m', `Studio request ${r.id}\n\n${a.text}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`))
        const commit = await head()
        try { await deploy('preview', 'studio') } catch (e) { await undo(); return tell(r, { status: 'failed', reply: `Built and tested, but ${e.message.split(':')[0]}.`, session: a.session }) }
        log(`request ${r.id}: on the preview (${commit.slice(0, 7)})`)
        return tell(r, { status: 'preview', reply: a.text || 'Done. It is on the preview.', session: a.session, commit: [...(r.commit || []), commit], wasBuilt: true })
      }
      problem = `The build or the tests failed. Fix it. Output (the end of it):\n\n${g.out}`
    }
    log(`request ${r.id}: round ${round + 1} did not pass`)
    a = await agent(problem, a.session, attached)
  }
  await undo()
  return tell(r, { status: 'failed', reply: a.ok ? `${a.text}\n\nI could not get this to build and pass its tests, so nothing was changed. Try asking for something smaller.` : a.text, session: a.session })
}

/** A dropped request that was on the preview: take its commits out again. */
async function unbuild(r) {
  log(`request ${r.id}: dropped, taking it off the preview`)
  await sync()
  const before = await head()
  for (const c of [...(r.commit || [])].reverse()) {
    const v = await git('revert', '--no-edit', c)
    if (!v.ok) { await git('revert', '--abort'); await git('reset', '-q', '--hard', before); return tell(r, { wasBuilt: false, reply: 'Later changes build on this one, so it could not be taken off the preview on its own.' }) }
  }
  const g = await gate()
  if (!g.ok) { await git('reset', '-q', '--hard', before); return tell(r, { wasBuilt: false, reply: 'Taking this off the preview broke later changes, so it stays for now.' }) }
  await deploy('preview', 'studio')
  return tell(r, { wasBuilt: false })
}

/** Everything on the preview goes to the real tracker. */
async function publish(list) {
  log(`publishing requests ${list.map((r) => r.id).join(', ')}`)
  try {
    await sync()
    const g = await gate()
    if (!g.ok) throw new Error('the tests no longer pass')
    if (conf.BEFORE_PUBLISH) await must('backup', sh('sh', ['-c', conf.BEFORE_PUBLISH], { timeout: 10 * 60_000 }))
    await must('push', sh('git', ['push', '-q', 'origin', 'studio:main'], { cwd: REPO, env: gitEnv }))
    await deploy('live', 'studio')
    for (const r of list) await studio('POST', `/requests/${r.id}`, { status: 'published', reply: `Published to the real tracker${r.publishBy ? ` (asked by ${r.publishBy.split('@')[0]})` : ''}. Reload it to see the change.` })
  } catch (e) {
    log('publishing failed:', e.message)
    for (const r of list) await studio('POST', `/requests/${r.id}`, { status: 'preview', reply: `Publishing did not work (${e.message.split(':')[0]}). It is still on the preview.` })
  }
}

// ---- the loop ----
await prepare()
log('builder ready')
for (;;) {
  try {
    const { requests } = await studio('GET', '/work')
    const publishing = requests.filter((r) => r.status === 'publishing')
    const dropped = requests.find((r) => r.status === 'dropped' && r.wasBuilt)
    // Something left "building" by a builder that stopped is taken up again.
    const next = requests.find((r) => r.status === 'waiting' || r.status === 'building')
    if (publishing.length) await publish(publishing)
    else if (dropped) await unbuild(dropped)
    else if (next) await build(next).catch(async (e) => { log(`request ${next.id}:`, e.message); await tell(next, { status: 'failed', reply: e.message.split('\n')[0].slice(0, 400) }).catch(() => {}) })
    else { await follow(); await sleep(5000) }
  } catch (e) {
    log(e.message)
    await sleep(15000)
  }
}
