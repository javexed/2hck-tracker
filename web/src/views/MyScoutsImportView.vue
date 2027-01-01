<script setup lang="ts">
// IT: bringing registrations and training over from MyScouts. Sign in, watch it copy, check what would
// change, load. Or scan: copy everything the sign-in is offered and keep it on the server for review.
// The server does the work and keeps going if this page is closed; the page asks how it is getting on.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { MyScoutsState } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiCheck, UiEmpty, UiInput, UiNotice, UiPageHeading, UiSegmented, UiTag, ask, toast } from '../ui'

const state = ref<MyScoutsState | null>(null)
const problem = ref('')
const busy = ref(false)
const form = reactive({ name: '', password: '', mode: 'check' as 'check' | 'scan', keep: false })
const MODES = [{ value: 'check', label: 'Check, then load' }, { value: 'scan', label: 'Scan and keep for review' }]
const working = computed(() => state.value?.stage === 'copying' || state.value?.stage === 'loading')
const step = computed(() => ({ idle: 1, failed: 1, copying: 2, ready: 3, saved: 3, loading: 4, done: 4 })[state.value?.stage ?? 'idle'])
const STEPS = ['Sign in', 'Copy', 'Check', 'Load']
const canStart = computed(() => !!form.name.trim() && !!form.password)

// How long it has been going, so a slow report does not look stuck.
const now = ref(Date.now())
const elapsed = computed(() => {
  const from = state.value?.startedAt ? new Date(state.value.startedAt).getTime() : 0
  const s = Math.max(0, Math.round((now.value - from) / 1000))
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`
})
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })

let timer: ReturnType<typeof setInterval> | undefined
function take(next: MyScoutsState) {
  const before = state.value?.stage
  state.value = next
  if (before && before !== next.stage) {
    if (next.stage === 'ready') toast('Copied. Check what would change, then load it.')
    if (next.stage === 'saved') toast('Scanned and kept for review.')
    if (next.stage === 'done') toast('Loaded into the tracker.')
    if (next.stage === 'failed') toast('The import stopped.')
  }
}
async function refresh() {
  now.value = Date.now()
  if (!working.value) return
  try { take(await api.myScoutsState()) } catch { /* the next tick tries again */ }
}
onMounted(async () => {
  try { state.value = await api.myScoutsState() } catch (e) { problem.value = problemText(e) }
  timer = setInterval(refresh, 1500)
})
onBeforeUnmount(() => clearInterval(timer))

async function run(what: () => Promise<MyScoutsState>) {
  busy.value = true; problem.value = ''
  try { take(await what()) } catch (e) { problem.value = problemText(e) } finally { busy.value = false }
}
const start = () => run(async () => {
  const next = await api.myScoutsStart({ name: form.name.trim(), password: form.password, mode: form.mode, keep: form.keep })
  form.password = ''; form.keep = false
  return next
})
async function load() {
  if (await ask({ title: 'Load this into the tracker?', body: 'Membership numbers, registration and training are updated from MyScouts. Nobody is added or removed. Take a backup of the tracker first.', yes: 'Load it' })) await run(api.myScoutsLoad)
}
async function discard() {
  if (await ask({ title: 'Throw the copy away?', body: 'Nothing in the tracker changes. To import later you sign in and copy again.', yes: 'Throw it away', danger: true })) await run(api.myScoutsDiscard)
}
type Decision = MyScoutsState['decisions'][number]
async function decide(d: Decision, action: 'inactive' | 'add' | 'leave') {
  const sure = action === 'inactive' ? await ask({ title: `Mark ${d.name} as having left ${d.section}?`, body: 'Their badges and history are kept. This can be changed back on their page.', yes: 'Mark as left' })
    : action === 'add' ? await ask({ title: `Add ${d.name} to ${d.section}?`, body: 'A new member is made with their name and MyScouts number. Fill in the rest on their page.', yes: 'Add them' }) : true
  if (!sure) return
  await run(() => api.myScoutsDecide(d.id, action))
  if (!problem.value) toast(action === 'leave' ? 'Left as it is. It will not be asked again.' : action === 'add' ? `${d.name} added.` : `${d.name} marked as left.`)
}
type Saved = MyScoutsState['saved'][number]
async function forget(l: Saved) {
  if (await ask({ title: `Forget the sign-in ${l.name}?`, body: 'It is deleted from this server and no longer used for the daily update.', yes: 'Forget it', danger: true })) await run(() => api.myScoutsForget(l.id))
}
async function removeScan(id: string) {
  if (await ask({ title: 'Remove this scan?', body: 'The reports it copied are deleted from the server.', yes: 'Remove it', danger: true })) await run(() => api.myScoutsRemoveScan(id))
}
</script>

<template>
  <UiPageHeading title="Import from MyScouts" :back="{ to: '/it', label: 'IT setup' }" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

  <UiEmpty v-if="state && !state.enabled" title="The import is not switched on for this server." />

  <template v-else-if="state">
    <ol class="steps" aria-label="Steps">
      <li v-for="(s, i) in STEPS" :key="s" :class="{ on: i + 1 === step, past: i + 1 < step || state.stage === 'done' }" :aria-current="i + 1 === step ? 'step' : undefined"><span aria-hidden="true">{{ i + 1 }}</span>{{ s }}</li>
    </ol>

    <div v-if="working" class="live" role="status" aria-live="polite">
      <span class="ui-spinner" aria-hidden="true"></span>
      <div><strong>{{ state.now }}</strong><div class="quiet">{{ state.stage === 'copying' ? 'Copying from MyScouts' : 'Loading into the tracker' }} · {{ elapsed }} · you can leave this page and come back</div></div>
    </div>
    <UiNotice v-else-if="state.stage === 'failed'" tone="problem" title="The import stopped. ">{{ state.problem }}</UiNotice>
    <UiNotice v-else-if="state.stage === 'done'" tone="ok" title="Loaded. ">The copy has been removed from the server.</UiNotice>
    <UiNotice v-else-if="state.stage === 'saved'" tone="ok" title="Scanned and kept for review. ">Nothing in the tracker was changed. The copy stays on this server until it is removed below.</UiNotice>
    <UiNotice v-else-if="state.stage === 'ready'" tone="info">{{ state.now }}</UiNotice>

    <section v-if="state.reports.length" aria-label="Reports" class="reports">
      <p v-if="state.orgs.length" class="quiet">This sign-in reports on: {{ state.orgs.join(', ') }}</p>
      <div v-for="r in state.reports" :key="r.name" class="report-row">
        <div class="row-head"><strong>{{ r.name }}</strong><UiTag :tone="r.ok ? 'ok' : 'problem'">{{ r.ok ? 'Copied' : 'Not copied' }}</UiTag></div>
        <div v-if="r.line" class="quiet">{{ r.line }}</div>
      </div>
    </section>

    <section v-for="(found, title) in { 'What loading would change': state.stage === 'ready' || state.stage === 'saved' ? state.preview : null, 'What was loaded': state.result }" :key="title" :aria-label="title">
      <template v-if="found">
        <h2>{{ title }}</h2>
        <table class="counts"><tbody><tr v-for="c in found.counts" :key="c.what"><td class="n">{{ c.n.toLocaleString() }}</td><td>{{ c.what }}</td></tr></tbody></table>
        <p v-if="!found.counts.length" class="quiet">Nothing.</p>
        <details v-for="l in found.lists" :key="l.what" class="list">
          <summary>{{ l.what }} <span class="quiet">({{ l.names.length }})</span></summary>
          <ul><li v-for="n in l.names" :key="n">{{ n }}</li></ul>
        </details>
      </template>
    </section>

    <div v-if="state.stage === 'ready'" class="actions">
      <UiButton :busy="busy" @click="load">Load into the tracker</UiButton>
      <UiButton variant="soft" :disabled="busy" @click="discard">Throw the copy away</UiButton>
    </div>

    <form v-if="state.stage !== 'copying' && state.stage !== 'loading' && state.stage !== 'ready'" class="signin" @submit.prevent="start">
      <h2>{{ state.stage === 'idle' ? 'Sign in to MyScouts' : 'Import again' }}</h2>
      <UiInput v-model="form.name" label="MyScouts user name" autocomplete="off" />
      <UiInput v-model="form.password" label="MyScouts password" type="password" autocomplete="off" :hint="form.keep ? 'Kept encrypted on this server and used once a day.' : 'Used for this import only. It is not saved.'" />
      <UiCheck v-model="form.keep">Save this sign-in and update from MyScouts every day</UiCheck>
      <UiSegmented v-model="form.mode" :options="MODES" label="What to do" />
      <p class="quiet">{{ form.mode === 'check' ? 'Copies the membership listing and the training report, and shows what would change before anything is written.' : 'Copies every report this sign-in is offered and keeps the copy on this server for review. Nothing is loaded.' }}</p>
      <UiButton type="submit" :busy="busy" :disabled="!canStart">{{ form.mode === 'check' ? 'Sign in and copy' : 'Sign in and scan' }}</UiButton>
    </form>

    <section v-if="state.saved.length" aria-label="Daily update" class="scans">
      <h2>Daily update</h2>
      <p class="quiet">Each morning the tracker signs in with each saved sign-in and loads registration, membership numbers and training. Anything else goes on the list to decide.</p>
      <div v-for="l in state.saved" :key="l.id" class="report-row scan">
        <div>
          <strong>{{ l.name }}</strong> <UiTag :tone="l.paused ? 'problem' : l.lastOk === false ? 'warn' : l.lastOk ? 'ok' : 'neutral'">{{ l.paused ? 'Stopped' : l.lastOk === false ? 'Did not work last time' : l.lastOk ? 'Working' : 'Starts tomorrow' }}</UiTag>
          <div class="quiet">Saved by {{ l.savedBy }}, {{ when(l.savedAt) }}<template v-if="l.lastOk !== null && l.lastRunAt"> · last run {{ when(l.lastRunAt) }}</template></div>
          <div v-if="l.lastSays" class="quiet">{{ l.lastSays }}</div>
          <div v-if="l.paused" class="quiet">To start it again, sign in below with the box ticked.</div>
        </div>
        <UiButton variant="soft" :disabled="busy || working" @click="forget(l)">Forget</UiButton>
      </div>
      <div v-if="state.saved.some((l) => !l.paused) && !working && state.stage !== 'ready'"><UiButton variant="soft" :busy="busy" @click="run(api.myScoutsRunSaved)">Update now</UiButton></div>
    </section>

    <section v-if="state.decisions.length" aria-label="To decide" class="scans">
      <h2>To decide <span class="quiet">({{ state.decisions.length }})</span></h2>
      <p class="quiet">Where MyScouts and the tracker disagreed at the last load. Nothing changes until you choose.</p>
      <div v-for="d in state.decisions" :key="d.id" class="report-row decision">
        <div><strong><RouterLink v-if="d.memberId" :to="`/members/${d.memberId}`">{{ d.name }}</RouterLink><template v-else>{{ d.name }}</template></strong><div class="quiet">{{ d.section }}<template v-if="d.section"> · </template>{{ d.says }}</div></div>
        <div class="choices">
          <UiButton v-if="d.kind === 'tracker_only' || d.kind === 'status'" variant="soft" :disabled="busy" @click="decide(d, 'inactive')">They have left</UiButton>
          <UiButton v-if="d.kind === 'myscouts_only' && d.section" variant="soft" :disabled="busy" @click="decide(d, 'add')">Add them</UiButton>
          <UiButton variant="soft" :disabled="busy" @click="decide(d, 'leave')">Leave as it is</UiButton>
        </div>
      </div>
    </section>

    <section v-if="state.scans.length" aria-label="Scans kept for review" class="scans">
      <h2>Scans kept for review</h2>
      <div v-for="s in state.scans" :key="s.id" class="report-row scan">
        <div><strong>{{ when(s.savedAt) }}</strong><div class="quiet">by {{ s.by }} · {{ s.reports }} reports, {{ s.rows.toLocaleString() }} rows</div></div>
        <UiButton variant="soft" :disabled="busy || working" @click="removeScan(s.id)">Remove</UiButton>
      </div>
    </section>
  </template>
</template>

<style scoped>
.steps { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); list-style: none; padding: 0; margin: 0 0 var(--space-4); color: var(--quiet); }
.steps li { display: flex; align-items: center; gap: var(--space-2); }
.steps span { display: inline-grid; place-items: center; width: 1.6rem; height: 1.6rem; border: 1px solid var(--line); border-radius: 50%; font-size: 0.85rem; }
.steps .on { color: var(--text); font-weight: 600; }
.steps .on span { background: var(--accent); border-color: var(--accent); color: #fff; }
.steps .past span { border-color: var(--ok); color: var(--ok); }
.live { display: flex; align-items: center; gap: var(--space-3); border: 1px solid var(--accent); border-radius: var(--radius); background: var(--card); padding: var(--space-3) var(--space-4); margin-bottom: var(--space-4); }
.live .ui-spinner { flex: none; width: 1.4rem; height: 1.4rem; border: 3px solid var(--accent); border-right-color: transparent; border-radius: 50%; animation: ui-spin 0.8s linear infinite; }
@media (prefers-reduced-motion: reduce) { .live .ui-spinner { animation: none; } }
.reports, .scans { display: grid; gap: var(--space-2); margin: var(--space-4) 0; }
.reports p { margin: 0; }
.report-row { border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: var(--space-3) var(--space-4); }
.report-row .quiet { overflow-wrap: anywhere; }
.decision { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); }
.choices { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.scans > p { margin: 0; }
.row-head, .scan { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.counts { border-collapse: collapse; width: 100%; max-width: 34rem; }
.counts td { padding: 2px var(--space-2) 2px 0; border-top: 1px solid var(--line); vertical-align: top; }
.counts .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; width: 4.5rem; }
.list { margin-top: var(--space-3); max-width: 34rem; }
.list summary { cursor: pointer; font-weight: 600; }
.list ul { margin: var(--space-1) 0 0; padding-left: 1.2rem; }
.actions { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: var(--space-5) 0; }
.signin { display: grid; gap: var(--space-3); max-width: 26rem; margin-top: var(--space-5); }
.signin p { margin: 0; }
</style>
