<script setup lang="ts">
// IT: bringing the group's records over from ScoutsTracker. Sign in, watch it copy, check what would change, load.
// The server does the work and keeps going if this page is closed; the page asks how it is getting on.
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { IMPORT_SECTIONS, type ImportState } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiCheck, UiEmpty, UiInput, UiNotice, UiPageHeading, UiTag, ask, toast } from '../ui'

type Section = (typeof IMPORT_SECTIONS)[number]
const NAMES: Record<Section, string> = { beavers: 'Beavers', cubs: 'Cubs', scouts: 'Scouts', venturers: 'Venturers', rovers: 'Rovers', group: 'Group' }
const STATUS: Record<ImportState['sections'][number]['status'], { word: string; tone?: 'ok' | 'warn' | 'problem' }> = {
  waiting: { word: 'Waiting' }, copying: { word: 'Copying' }, copied: { word: 'Copied', tone: 'ok' }, pin: { word: 'PIN refused', tone: 'warn' },
  'no-pin': { word: 'No PIN set', tone: 'warn' }, failed: { word: 'Not copied', tone: 'problem' }, loading: { word: 'Loading' }, loaded: { word: 'Loaded', tone: 'ok' },
}

const state = ref<ImportState | null>(null)
const problem = ref('')
const busy = ref(false)
const form = reactive({ email: '', password: '', pin: '', terms: false })
const chosen = reactive<Record<Section, boolean>>({ beavers: true, cubs: true, scouts: true, venturers: true, rovers: true, group: true })
const pins = reactive<Partial<Record<Section, string>>>({})
const working = computed(() => state.value?.stage === 'copying' || state.value?.stage === 'loading')
const step = computed(() => ({ idle: 1, failed: 1, copying: 2, ready: 3, loading: 4, done: 4 })[state.value?.stage ?? 'idle'])
const STEPS = ['Sign in', 'Copy', 'Check', 'Load']
const validPin = (p: string | undefined) => /^\d{3,12}$/.test(p ?? '')
const canStart = computed(() => form.email.trim().length > 2 && !!form.password && validPin(form.pin) && form.terms && IMPORT_SECTIONS.some((s) => chosen[s]))

// How long it has been going, so a slow section does not look stuck.
const now = ref(Date.now())
const elapsed = computed(() => {
  const from = state.value?.startedAt ? new Date(state.value.startedAt).getTime() : 0
  const s = Math.max(0, Math.round((now.value - from) / 1000))
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`
})

let timer: ReturnType<typeof setInterval> | undefined
function take(next: ImportState) {
  const before = state.value?.stage
  state.value = next
  if (before && before !== next.stage) {
    if (next.stage === 'ready') toast(next.preview ? 'Copied. Check what would change, then load it.' : 'The security PIN was refused.')
    if (next.stage === 'done') toast('Loaded into the tracker.')
    if (next.stage === 'failed') toast('The import stopped.')
  }
}
async function refresh() {
  now.value = Date.now()
  if (!working.value) return
  try { take(await api.importState()) } catch { /* the next tick tries again */ }
}
onMounted(async () => {
  try { state.value = await api.importState() } catch (e) { problem.value = problemText(e) }
  timer = setInterval(refresh, 1500)
})
onBeforeUnmount(() => clearInterval(timer))

async function run(what: () => Promise<ImportState>) {
  busy.value = true; problem.value = ''
  try { take(await what()) } catch (e) { problem.value = problemText(e) } finally { busy.value = false }
}
const start = () => run(async () => {
  const next = await api.importStart({ email: form.email.trim(), password: form.password, pin: form.pin, acceptTerms: true, sections: IMPORT_SECTIONS.filter((s) => chosen[s]) })
  form.password = ''; form.pin = ''; form.terms = false
  return next
})
const retry = (section: Section) => run(async () => {
  const next = await api.importRetry({ section, pin: pins[section] ?? '' })
  pins[section] = ''
  return next
})
async function load() {
  const names = state.value?.preview?.map((p) => p.section).join(', ')
  if (await ask({ title: 'Load this into the tracker?', body: `Members, badges and events of ${names} are added and updated. Take a backup of the tracker first.`, yes: 'Load it' })) await run(api.importLoad)
}
async function discard() {
  if (await ask({ title: 'Throw the copy away?', body: 'Nothing in the tracker changes. To import later you sign in and copy again.', yes: 'Throw it away', danger: true })) await run(api.importDiscard)
}
</script>

<template>
  <UiPageHeading title="Import from ScoutsTracker" :back="{ to: '/it', label: 'IT setup' }" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

  <UiEmpty v-if="state && !state.enabled" title="The import is not switched on for this server." />

  <template v-else-if="state">
    <ol class="steps" aria-label="Steps">
      <li v-for="(s, i) in STEPS" :key="s" :class="{ on: i + 1 === step, past: i + 1 < step || state.stage === 'done' }" :aria-current="i + 1 === step ? 'step' : undefined"><span aria-hidden="true">{{ i + 1 }}</span>{{ s }}</li>
    </ol>

    <div v-if="working" class="live" role="status" aria-live="polite">
      <span class="ui-spinner" aria-hidden="true"></span>
      <div><strong>{{ state.now }}</strong><div class="quiet">{{ state.stage === 'copying' ? 'Copying from ScoutsTracker' : 'Loading into the tracker' }} · {{ elapsed }} · you can leave this page and come back</div></div>
    </div>
    <UiNotice v-else-if="state.stage === 'failed'" tone="problem" title="The import stopped. ">{{ state.problem }}</UiNotice>
    <UiNotice v-else-if="state.stage === 'done'" tone="ok" title="Loaded. ">The copy has been removed from the server.</UiNotice>
    <UiNotice v-else-if="state.stage === 'ready'" :tone="state.preview ? 'info' : 'warn'">{{ state.now }}</UiNotice>

    <section v-if="state.sections.length" aria-label="Sections" class="sections">
      <div v-for="s in state.sections" :key="s.key" class="section-row" :data-section="s.key">
        <div class="row-head"><strong>{{ NAMES[s.key] }}</strong><UiTag :tone="STATUS[s.status].tone">{{ STATUS[s.status].word }}</UiTag></div>
        <div v-if="s.line" class="quiet">{{ s.line }}</div>
        <form v-if="s.status === 'pin' && state.canRetry && state.stage === 'ready'" class="retry" @submit.prevent="retry(s.key)">
          <UiInput v-model="pins[s.key]" :label="`Security PIN for the ${NAMES[s.key]} login`" type="password" inputmode="numeric" autocomplete="off" />
          <UiButton type="submit" variant="soft" :busy="busy" :disabled="!validPin(pins[s.key])">Try again</UiButton>
        </form>
      </div>
    </section>

    <section v-for="(list, title) in { 'What loading would change': state.stage === 'ready' ? state.preview : null, 'What was loaded': state.result }" :key="title" :aria-label="title">
      <template v-if="list?.length">
        <h2>{{ title }}</h2>
        <div class="counts">
          <table v-for="p in list" :key="p.section">
            <caption>{{ p.section }}</caption>
            <tbody><tr v-for="c in p.counts" :key="c.what"><td class="n">{{ c.n.toLocaleString() }}</td><td>{{ c.what }}</td></tr></tbody>
          </table>
        </div>
      </template>
    </section>

    <div v-if="state.stage === 'ready'" class="actions">
      <UiButton v-if="state.preview" :busy="busy" @click="load">Load into the tracker</UiButton>
      <UiButton variant="soft" :disabled="busy" @click="discard">Throw the copy away</UiButton>
    </div>

    <form v-if="state.stage === 'idle' || state.stage === 'failed' || state.stage === 'done'" class="signin" @submit.prevent="start">
      <h2>{{ state.stage === 'idle' ? 'Sign in to ScoutsTracker' : 'Import again' }}</h2>
      <UiInput v-model="form.email" label="ScoutsTracker email address" type="email" autocomplete="off" />
      <UiInput v-model="form.password" label="ScoutsTracker password" type="password" autocomplete="off" hint="Used for this import only. It is not saved." />
      <UiInput v-model="form.pin" label="Security PIN" type="password" inputmode="numeric" autocomplete="off" :error="form.pin && !validPin(form.pin) ? 'Digits only.' : undefined" />
      <fieldset class="which">
        <legend>Sections to bring over</legend>
        <UiCheck v-for="s in IMPORT_SECTIONS" :key="s" v-model="chosen[s]">{{ NAMES[s] }}</UiCheck>
      </fieldset>
      <div class="terms">
        <UiCheck v-model="form.terms">I accept <a href="https://scoutstracker.ca/legal/termsofservice.html" target="_blank" rel="noopener noreferrer">ScoutsTracker's terms of service</a></UiCheck>
        <p>This is a one-time copy of your own group's records. It signs in as you, once, reads what your login may see, and changes nothing there. ScoutsTracker may ask for its terms before the sign-in, and the import presses Accept in your name. Section 5.4 says not to use automated means; this acts for you, but it is a program: going ahead is your decision.</p>
      </div>
      <UiButton type="submit" :busy="busy" :disabled="!canStart">Sign in and copy</UiButton>
    </form>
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
.sections { display: grid; gap: var(--space-2); margin: var(--space-4) 0; }
.section-row { border: 1px solid var(--line); border-left: 4px solid var(--section, var(--line)); border-radius: var(--radius); background: var(--card); padding: var(--space-3) var(--space-4); }
.row-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.section-row .quiet { overflow-wrap: anywhere; }
.retry { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-3); margin-top: var(--space-2); }
.counts { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr)); gap: var(--space-4); align-items: start; }
.counts table { border-collapse: collapse; width: 100%; }
.counts caption { text-align: left; font-weight: 600; padding-bottom: var(--space-1); }
.counts td { padding: 2px var(--space-2) 2px 0; border-top: 1px solid var(--line); vertical-align: top; }
.counts .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; width: 4.5rem; }
.actions { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: var(--space-5) 0; }
.signin { display: grid; gap: var(--space-3); max-width: 26rem; margin-top: var(--space-5); }
.which { border: 0; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr)); gap: var(--space-1); }
.terms p { margin: var(--space-1) 0 0; color: var(--quiet); font-size: 0.9rem; }
.which legend { font-weight: 600; padding: 0; margin-bottom: var(--space-1); }
</style>
