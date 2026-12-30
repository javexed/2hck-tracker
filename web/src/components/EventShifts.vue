<script setup lang="ts">
// An event's sign-up sheet: shifts (time slots) and slots with no time (something to bring, a job).
// A family signs up its own with one tap and may add a few words; a Scouter who sees the roster adds anyone;
// those who plan events set the sheet.
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { ShiftFor, Shifts } from 'shared'
import { api, problemText } from '../api'
import { toLocalInput } from '../lib/dates'
import { UiButton, UiCheck, UiInput, UiNotice, UiSegmented, UiSelect, UiTag, ask, toast } from '../ui'

const props = defineProps<{ eventId: number; startsAt: string; endsAt: string | null }>()
const s = ref<Shifts | null>(null)
const problem = ref('')
const busy = ref(false)
onMounted(async () => {
  try { s.value = await api.shifts(props.eventId) } catch (e) { problem.value = problemText(e) }
  // Arriving by a link to the sheet: bring it into view once it is there.
  if (location.hash === '#sign-up-sheet') { await nextTick(); document.getElementById('sign-up-sheet')?.scrollIntoView({ block: 'start' }) }
})
async function run(action: () => Promise<Shifts>, said?: string) {
  busy.value = true; problem.value = ''
  try { s.value = await action(); if (said) toast(said); return true } catch (e) { problem.value = problemText(e); return false } finally { busy.value = false }
}

type Shift = Shifts['shifts'][number]
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const hours = (x: { startsAt: string | null; endsAt: string | null }) => (x.startsAt && x.endsAt ? Math.round(((Date.parse(x.endsAt) - Date.parse(x.startsAt)) / 3600000) * 4) / 4 : 0)
const manyDays = computed(() => new Set((s.value?.shifts ?? []).flatMap((x) => (x.startsAt ? [dayOf(x.startsAt)] : []))).size > 1)
const when = (x: Shift) => (x.startsAt && x.endsAt ? `${manyDays.value ? `${dayOf(x.startsAt)}, ` : ''}${clock(x.startsAt)} to ${clock(x.endsAt)} · ${hours(x)} h` : '')
const full = (x: Shift) => x.wanted > 0 && x.taken >= x.wanted
const places = (x: Shift) => (x.wanted ? `${x.taken} of ${x.wanted}` : `${x.taken} signed up`)
const own = computed(() => s.value?.pick.filter((p) => p.own) ?? [])
const others = (x: Shift) => s.value?.pick.filter((p) => !p.own && fits(x, p) && !x.people.some((o) => o.memberId === p.memberId)) ?? []
const isOn = (x: Shift, memberId: number) => x.people.some((p) => p.memberId === memberId)
const sign = (x: Shift, memberId: number, on: boolean) => run(() => api.shiftSignup(props.eventId, x.id, memberId, on))
// A few words with a sign-up ("I can bring two"): written by the family for their own, or by a Scouter.
const noting = ref<{ shift: number; member: number; text: string } | null>(null)
const mayNote = (memberId: number) => !!s.value && (s.value.may.manage || s.value.pick.some((p) => p.memberId === memberId))
async function saveNote(x: Shift) {
  const n = noting.value
  if (!n) return
  noting.value = null
  await run(() => api.shiftSignup(props.eventId, x.id, n.member, true, n.text), 'Note saved.')
}
/** Each person's hours over all their shifts, for those who see names. */
const totals = computed(() => {
  const by = new Map<string, number>()
  for (const x of s.value?.shifts ?? []) for (const p of x.people) by.set(p.name, (by.get(p.name) ?? 0) + hours(x))
  return [...by].sort((a, b) => a[0].localeCompare(b[0]))
})

// The timeline: each day's shifts as blocks down the hours of the day, side by side where they overlap,
// coloured by how full they are. Tapping one opens it below, to sign up. What has no time stays a list.
const view = ref<'timeline' | 'list'>('timeline')
const VIEWS = [{ value: 'timeline', label: 'Timeline' }, { value: 'list', label: 'List' }] as const
const timed = computed(() => (s.value?.shifts ?? []).filter((x) => x.startsAt && x.endsAt))
const keyOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const left = (x: Shift) => (x.wanted ? Math.max(0, x.wanted - x.taken) : 0)
const days = computed(() => {
  const by = new Map<string, Shift[]>()
  for (const x of timed.value) by.set(keyOf(x.startsAt!), [...(by.get(keyOf(x.startsAt!)) ?? []), x])
  return [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([key, list]) => ({ key, label: dayOf(list[0]!.startsAt!), open: list.reduce((n, x) => n + left(x), 0) }))
})
const dayPicked = ref('')
const chosen = ref<number | null>(null)
// The day shown first is the first that still needs someone.
watch(days, (now) => { if (!now.some((d) => d.key === dayPicked.value)) dayPicked.value = (now.find((d) => d.open) ?? now[0])?.key ?? '' }, { immediate: true })
const board = computed(() => {
  const list = timed.value.filter((x) => keyOf(x.startsAt!) === dayPicked.value).sort((a, b) => a.startsAt!.localeCompare(b.startsAt!) || a.endsAt!.localeCompare(b.endsAt!))
  if (!list.length) return null
  // By the clock on the wall, so the day the clocks change still fits its 24 rows; what ends on a later day runs to midnight.
  const quarter = (iso: string) => { const d = new Date(iso); return keyOf(iso) !== dayPicked.value ? 96 : d.getHours() * 4 + Math.round(d.getMinutes() / 15) }
  // Whole hours around the day's shifts; one that runs past midnight is drawn to the end of the day.
  const from = Math.floor(Math.min(...list.map((x) => quarter(x.startsAt!))) / 4) * 4
  const to = Math.min(96, Math.ceil(Math.max(...list.map((x) => quarter(x.endsAt!))) / 4) * 4)
  const ends: number[] = []
  const blocks = list.map((x) => {
    const a = quarter(x.startsAt!), b = Math.max(a + 2, Math.min(96, quarter(x.endsAt!)))
    let lane = ends.findIndex((e) => e <= a)
    if (lane < 0) lane = ends.length
    ends[lane] = b
    return { x, lane, row: `${a - from + 1} / ${b - from + 1}` }
  })
  const hours = Array.from({ length: (to - from) / 4 }, (_, i) => ({ row: `${i * 4 + 1} / span 4`, label: new Date(2000, 0, 1, from / 4 + i).toLocaleTimeString(undefined, { hour: 'numeric' }) }))
  return { blocks, hours, lanes: ends.length, rows: to - from }
})
const mineOn = (x: Shift) => own.value.some((p) => isOn(x, p.memberId))
const tone = (x: Shift) => (full(x) ? 'full' : !x.wanted ? 'any' : x.taken ? 'some' : 'none')
const room = (x: Shift) => (full(x) ? 'Full' : x.wanted ? `${left(x)} left` : `${x.taken} signed up`)
const onTimeline = computed(() => view.value === 'timeline' && timed.value.length > 0 && !rows.value)
/** On the timeline, a timed shift's card shows only when its block is tapped; on paper every one is listed. */
const tucked = (x: Shift) => onTimeline.value && !!x.startsAt && chosen.value !== x.id
/** With the timeline, the timed shifts come first (the one tapped shows right under it), then what has no time. */
const listed = computed(() => { const all = s.value?.shifts ?? []; return onTimeline.value ? [...all.filter((x) => x.startsAt), ...all.filter((x) => !x.startsAt)] : all })
const firstLoose = computed(() => listed.value.find((x) => !x.startsAt)?.id)
async function choose(x: Shift) {
  chosen.value = chosen.value === x.id ? null : x.id
  if (chosen.value) { await nextTick(); document.getElementById(`shift-${x.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }
}

// Setting the shifts: the whole list is edited, then saved at once.
interface Row { id?: number; title: string; timed: boolean; startsAt: string; endsAt: string; wanted: number; taken: number; for: ShiftFor }
const FOR = [{ value: 'anyone', label: 'Anyone' }, { value: 'adults', label: 'Adults' }, { value: 'youth', label: 'Youth' }]
const FOR_TAG: Record<ShiftFor, string> = { anyone: '', adults: 'Adults', youth: 'Youth' }
/** Who may take a place: a youth not one for adults, an adult not one for youth. */
const fits = (x: Shift, p: { youth: boolean }) => (p.youth ? x.for !== 'adults' : x.for !== 'youth')
const rows = ref<Row[] | null>(null)
const counts = ref(true)
const plusHours = (local: string, n: number) => toLocalInput(new Date(new Date(local).getTime() + n * 3600000).toISOString())
function edit() {
  counts.value = s.value!.hoursCount
  const start = toLocalInput(props.startsAt)
  rows.value = s.value!.shifts.map((x) => ({ id: x.id, title: x.title, timed: !!x.startsAt, startsAt: x.startsAt ? toLocalInput(x.startsAt) : start, endsAt: x.endsAt ? toLocalInput(x.endsAt) : plusHours(start, 2), wanted: x.wanted, taken: x.taken, for: x.for }))
  if (!rows.value.length) add()
}
/** A new shift starts where the last one ends (the first, when the event starts) and runs as long as the last, or two hours. */
function add(timed = true) {
  const last = rows.value!.filter((r) => r.timed).at(-1)
  const startsAt = last ? last.endsAt : toLocalInput(props.startsAt)
  const length = last ? (Date.parse(last.endsAt) - Date.parse(last.startsAt)) / 3600000 : 2
  rows.value!.push({ title: '', timed, startsAt, endsAt: plusHours(startsAt, length > 0 ? length : 2), wanted: timed ? (last?.wanted ?? 0) : 1, taken: 0, for: 'anyone' })
}
async function drop(i: number) {
  const r = rows.value![i]!
  if (r.taken && !(await ask({ title: `Remove “${r.title}”?`, body: `${r.taken} signed up for it. They come off when you save.`, yes: 'Remove', danger: true }))) return
  rows.value!.splice(i, 1)
}
async function save() {
  const input = { hoursCount: counts.value, shifts: rows.value!.map((r) => ({ ...(r.id ? { id: r.id } : {}), title: r.title, startsAt: r.timed ? new Date(r.startsAt).toISOString() : null, endsAt: r.timed ? new Date(r.endsAt).toISOString() : null, wanted: Number(r.wanted) || 0, for: r.for })) }
  if (await run(() => api.saveShifts(props.eventId, input), 'Sign-up sheet saved.')) rows.value = null
}
</script>

<template>
  <section v-if="s && (s.shifts.length || s.may.manage)" id="sign-up-sheet" aria-label="Sign-up sheet" class="shifts">
    <div v-if="s.shifts.length || rows" class="heading">
      <h2>Sign-up sheet <span v-if="s.shifts.length" class="count">{{ s.shifts.length }}</span></h2>
      <UiButton v-if="s.may.manage && !rows" variant="soft" class="no-print" @click="edit">Change the sheet</UiButton>
    </div>
    <div v-else class="row no-print"><UiButton variant="soft" class="small" @click="edit">Add a sign-up sheet</UiButton></div>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

    <form v-if="rows" class="form no-print" @submit.prevent="save">
      <div v-for="(r, i) in rows" :key="i" class="row edit">
        <UiInput v-model="r.title" label="What" maxlength="80" :placeholder="r.timed ? 'Morning table' : 'Bring a tarp'" />
        <template v-if="r.timed">
          <UiInput v-model="r.startsAt" label="Starts" type="datetime-local" />
          <UiInput v-model="r.endsAt" label="Ends" type="datetime-local" :min="r.startsAt" />
        </template>
        <UiInput v-model.number="r.wanted" :label="r.timed ? 'People needed' : 'How many needed'" type="number" min="0" max="500" class="short" :required="false" />
        <UiSelect v-model="r.for" label="For" :options="FOR" class="short" />
        <UiButton variant="link" @click="drop(i)">Remove</UiButton>
      </div>
      <p class="quiet small">Leave the number at 0 when any number will do.</p>
      <UiCheck v-model="counts">Hours on a shift count as service hours for the youth who came</UiCheck>
      <div class="row">
        <UiButton variant="soft" @click="add(true)">Add a shift</UiButton>
        <UiButton variant="soft" @click="add(false)">Add something to bring or do</UiButton>
        <UiButton type="submit" :busy="busy">Save</UiButton>
        <UiButton variant="link" @click="rows = null">Cancel</UiButton>
      </div>
    </form>

    <template v-else>
      <div v-if="timed.length" class="row no-print"><UiSegmented v-model="view" label="Show as" :options="VIEWS" /></div>
      <div v-if="onTimeline && board" class="timeline no-print">
        <div v-if="days.length > 1" class="days">
          <button v-for="d in days" :key="d.key" type="button" class="day" :class="{ on: d.key === dayPicked }" :aria-pressed="d.key === dayPicked" @click="dayPicked = d.key; chosen = null">
            <strong>{{ d.label }}</strong><span>{{ d.open ? `${d.open} needed` : 'All set' }}</span>
          </button>
        </div>
        <div class="board" :style="{ gridTemplateRows: `repeat(${board.rows}, 1rem)`, gridTemplateColumns: `3.4rem repeat(${board.lanes}, minmax(0, 1fr))` }">
          <div v-for="h in board.hours" :key="h.row" class="hour" :style="{ gridRow: h.row }"><span>{{ h.label }}</span></div>
          <button v-for="b in board.blocks" :key="b.x.id" type="button" class="block" :class="[tone(b.x), { mine: mineOn(b.x), on: chosen === b.x.id }]" :style="{ gridRow: b.row, gridColumn: b.lane + 2 }"
            :aria-pressed="chosen === b.x.id" :aria-label="`${b.x.title}, ${clock(b.x.startsAt!)} to ${clock(b.x.endsAt!)}, ${room(b.x)}${mineOn(b.x) ? ', you are on it' : ''}`" @click="choose(b.x)">
            <strong>{{ b.x.title }}</strong>
            <span>{{ clock(b.x.startsAt!) }} – {{ clock(b.x.endsAt!) }}</span>
            <span class="room">{{ room(b.x) }}<template v-if="mineOn(b.x)"> · you are on it</template></span>
          </button>
        </div>
        <p class="legend quiet small"><span class="key none"></span> nobody yet <span class="key some"></span> more needed <span class="key full"></span> full<template v-if="chosen === null"> · Tap a shift to sign up.</template></p>
      </div>
      <template v-for="x in listed" :key="x.id">
      <h3 v-if="onTimeline && x.id === firstLoose" class="no-print">To bring or do</h3>
      <div :id="`shift-${x.id}`" class="shift" :class="{ tucked: tucked(x), picked: onTimeline && chosen === x.id }">
        <div class="top">
          <div><strong>{{ x.title }}</strong> <UiTag v-if="FOR_TAG[x.for]">{{ FOR_TAG[x.for] }}</UiTag><div v-if="when(x)" class="quiet">{{ when(x) }}</div></div>
          <UiTag :tone="full(x) ? 'ok' : x.wanted ? 'warn' : 'neutral'">{{ places(x) }}{{ full(x) ? ', full' : '' }}</UiTag>
        </div>
        <ul v-if="x.people.length" class="who">
          <li v-for="p in x.people" :key="p.memberId">
            <span>{{ p.name }}<span v-if="p.note && !(noting?.shift === x.id && noting.member === p.memberId)" class="quiet">: {{ p.note }}</span></span>
            <form v-if="noting?.shift === x.id && noting.member === p.memberId" class="note no-print" @submit.prevent="saveNote(x)">
              <input v-model="noting.text" class="ui-input" maxlength="120" placeholder="I can bring two" :aria-label="`Note for ${p.name} on ${x.title}`" />
              <UiButton type="submit" variant="link">Save</UiButton>
            </form>
            <button v-else-if="mayNote(p.memberId) && (s.may.signUp || s.may.manage)" type="button" class="off note-button no-print" :disabled="busy" :aria-label="`${p.note ? 'Change the' : 'Add a'} note for ${p.name} on ${x.title}`" @click="noting = { shift: x.id, member: p.memberId, text: p.note }">{{ p.note ? 'Edit' : 'Add a note' }}</button>
            <button v-if="s.may.signUp || s.may.manage" type="button" class="off no-print" :disabled="busy" :aria-label="`Take ${p.name} off ${x.title}`" @click="sign(x, p.memberId, false)">×</button>
          </li>
        </ul>
        <div v-if="s.may.signUp" class="row no-print">
          <template v-for="p in own" :key="p.memberId">
            <UiButton v-if="!isOn(x, p.memberId) && fits(x, p)" :disabled="busy || (full(x) && !s.may.manage)" @click="sign(x, p.memberId, true)">Sign up {{ own.length > 1 ? p.name.split(' ')[0] : '' }}</UiButton>
          </template>
          <select v-if="others(x).length" class="ui-input short" :aria-label="`Add someone to ${x.title}`" :disabled="busy || (full(x) && !s.may.manage)" @change="sign(x, Number(($event.target as HTMLSelectElement).value), true); ($event.target as HTMLSelectElement).value = ''">
            <option value="">Add someone…</option>
            <option v-for="p in others(x)" :key="p.memberId" :value="p.memberId">{{ p.name }}</option>
          </select>
        </div>
      </div>
      </template>
      <p v-if="totals.length > 1 && s.pick.some((p) => !p.own)" class="quiet small">Hours: {{ totals.map(([name, h]) => `${name} ${h}`).join(' · ') }}</p>
      <p v-if="s.shifts.length && s.hoursCount" class="quiet small">Hours on a shift count as service hours for the youth who came.</p>
    </template>
  </section>
</template>

<style scoped>
.timeline { margin: var(--space-2) 0 var(--space-3); }
.days { display: flex; gap: var(--space-2); overflow-x: auto; padding-bottom: var(--space-2); }
.day { flex: none; display: grid; gap: 0.1rem; text-align: left; padding: var(--space-1) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); color: inherit; font: inherit; cursor: pointer; }
.day span { font-size: var(--text-small); color: var(--quiet); }
.day.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.board { display: grid; column-gap: var(--space-1); border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: var(--space-2) var(--space-2) var(--space-2) 0; }
.hour { grid-column: 1 / -1; border-top: 1px solid var(--line); }
.hour span { display: block; width: 3.4rem; padding: 0 var(--space-1) 0 var(--space-2); font-size: 0.75rem; color: var(--quiet); line-height: 1.4; }
.block { --tone: var(--quiet); display: flex; flex-direction: column; gap: 0.05rem; min-width: 0; overflow: hidden; margin: 1px 0; padding: 0.2rem 0.45rem; text-align: left; font: inherit; font-size: var(--text-small); line-height: 1.25; color: var(--text); cursor: pointer;
  border: 1px solid var(--tone); border-left-width: 5px; border-radius: 6px; background: color-mix(in srgb, var(--tone) 14%, var(--card)); }
.block strong, .block span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.block .room { font-weight: 600; }
.block.none { --tone: var(--problem); } .block.some { --tone: var(--warn); } .block.full { --tone: var(--ok); }
.block.mine { border-style: double; border-width: 3px 3px 3px 5px; }
.block.on { outline: 2px solid var(--accent); outline-offset: 1px; }
.legend { margin: var(--space-2) 0 0; }
.key { display: inline-block; width: 0.8rem; height: 0.8rem; border-radius: 3px; vertical-align: -1px; margin-left: var(--space-2); background: var(--quiet); }
.key:first-child { margin-left: 0; }
.key.none { background: var(--problem); } .key.some { background: var(--warn); } .key.full { background: var(--ok); }
.shift.tucked { display: none; }
.shift.picked { border-color: var(--accent); }
@media print { .shift.tucked { display: block; } }
h3 { margin: var(--space-3) 0 var(--space-2); font-size: 1rem; }
.heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.shift { border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-3); margin-bottom: var(--space-2); background: var(--card); }
.top { display: flex; align-items: start; justify-content: space-between; gap: var(--space-3); }
.who { list-style: none; padding: 0; margin: var(--space-2) 0; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); }
.who li { display: inline-flex; align-items: center; gap: var(--space-1); padding: 0.15rem 0.6rem; border: 1px solid var(--line); border-radius: 999px; }
.off { border: 0; background: none; color: inherit; font: inherit; font-size: 1.1rem; line-height: 1; cursor: pointer; min-width: 1.75rem; min-height: 1.75rem; }
.shift .row { margin-top: var(--space-2); }
.who li { flex-wrap: wrap; max-width: 100%; }
.note { display: inline-flex; align-items: center; gap: var(--space-1); }
.note .ui-input { width: 11rem; max-width: 60vw; padding: 0.15rem 0.4rem; }
.note-button { font-size: 0.85rem; text-decoration: underline; color: var(--quiet); }
.shift select { width: auto; }
.edit { align-items: end; border-bottom: 1px solid var(--line); padding-bottom: var(--space-2); }
</style>
