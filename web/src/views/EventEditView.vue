<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { EVENT_KINDS, REPEAT_MAX, LED_BY, PROGRAM_AREAS, RISK_TIERS, type RiskTier, type BadgeDetail, type BadgeSummary, type EventInput, type EventKindDefault, type EventPlanInput, withoutTags } from 'shared'
import { api, problemText } from '../api'
import { toLocalInput } from '../lib/dates'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiField, UiInput, UiNotice, UiPageHeading, UiSegmented, UiSelect, UiTextarea, ask, toast } from '../ui'

const session = useSession()

const props = defineProps<{ id?: number }>()
const router = useRouter()
// /events/new?from=12 starts from a copy of event 12.
const idea = useRoute().query
const copyOf = Number(idea.from) || undefined
// A copy starts with the other outing's emergency response plan; an event being edited keeps its own, which has its own page.
let copiedPlan: EventPlanInput | null = null
const problem = ref('')
const busy = ref(false)

// The form keeps what the inputs show; save() turns it into an EventInput.
const f = ref({
  title: '', kind: '', allDay: false, day: '', startTime: '', endTime: '', manyDays: false, endDay: '', location: '', status: 'scheduled' as EventInput['status'],
  description: '', leaderNotes: '', costYouth: '', costLeader: '', signupsOpen: true, requirementIds: [] as string[], nights: 0, hikes: 0, serviceHours: 0,
  leadersOnly: false, adultsOnly: false, guestsAllowed: false, costGuest: '', noAttendance: false, riskTier: '' as RiskTier, areas: [] as string[], ledBy: '' as NonNullable<EventInput['ledBy']>, lead: '', aims: '',
  // A new event starts with both reminders on; one being edited or copied shows what it has.
  askAgain: true, askAgainDays: 3, remindGoing: true,
})
// The sections it is for. The one running it (the section in view for a new event) is always in; the others are ticked.
const sections = ref<{ id: number; name: string }[]>([])
const owner = ref(session.me?.section ?? 0)
const also = ref<number[]>([])
/** A section that pays differently: what it pays, as typed. */
const otherCost = ref<Record<number, { on: boolean; youth: string; leader: string }>>({})
const others = computed(() => sections.value.filter((s) => s.id !== owner.value))
const shared = computed(() => others.value.filter((s) => also.value.includes(s.id)))
const costOf = (id: number) => (otherCost.value[id] ??= { on: false, youth: '', leader: '' })
const everySection = computed(() => others.value.length > 0 && others.value.every((s) => also.value.includes(s.id)))
function allSections(on: boolean) { also.value = on ? others.value.map((s) => s.id) : [] }

onMounted(async () => {
  try {
    catalogue.value = await api.badges()
    sections.value = await api.allSections()
    usual.value = await api.eventDefaults()
    // /events/new?title=…&about=…&area=… starts from an activity idea.
    if (props.id === undefined && copyOf === undefined) {
      if (typeof idea.title === 'string') Object.assign(f.value, { title: idea.title.slice(0, 150), description: typeof idea.about === 'string' ? idea.about.slice(0, 4000) : '', areas: typeof idea.area === 'string' && idea.area ? [idea.area] : [] })
      return
    }
    const e = await api.event((props.id ?? copyOf)!)
    f.value = {
      title: e.title, kind: e.kind, allDay: e.allDay, day: toLocalInput(e.startsAt, true), startTime: toLocalInput(e.startsAt).slice(11), endTime: toLocalInput(e.endsAt).slice(11),
      manyDays: !!e.endsAt && toLocalInput(e.endsAt, true) !== toLocalInput(e.startsAt, true), endDay: toLocalInput(e.endsAt, true), location: e.location, status: e.status,
      description: e.description, leaderNotes: e.leaderNotes ?? '', costYouth: e.costYouthCents ? String(e.costYouthCents / 100) : '',
      costLeader: e.costLeaderCents ? String(e.costLeaderCents / 100) : '', signupsOpen: e.signupsOpen, requirementIds: e.requirements.map((r) => r.id), nights: e.nights, hikes: e.hikes, serviceHours: e.serviceHours,
      leadersOnly: e.leadersOnly, adultsOnly: e.adultsOnly, guestsAllowed: e.guestsAllowed, costGuest: e.costGuestCents ? String(e.costGuestCents / 100) : '', noAttendance: e.noAttendance, riskTier: e.riskTier, areas: [...e.areas], ledBy: e.ledBy as NonNullable<EventInput['ledBy']>, lead: e.lead, aims: e.aims,
      askAgain: !!e.reminders?.askAgainDays, askAgainDays: e.reminders?.askAgainDays ?? 3, remindGoing: !!e.reminders?.remindGoing,
    }
    // An event being changed keeps the section that runs it; a copy is run by the section in view.
    if (props.id !== undefined) owner.value = e.sections[0] ?? owner.value
    also.value = e.sections.filter((s) => s !== owner.value)
    otherCost.value = Object.fromEntries(e.sectionCosts.filter((c) => c.sectionId !== owner.value).map((c) => [c.sectionId, { on: true, youth: c.youthCents ? String(c.youthCents / 100) : '', leader: c.leaderCents ? String(c.leaderCents / 100) : '' }]))
    if (props.id !== undefined) went.value = { asked: e.reminders?.askedAgainAt ?? null, reminded: e.reminders?.remindedAt ?? null }
    if (props.id !== undefined) later.value = e.series?.later ?? 0
    if (props.id === undefined) copiedPlan = { firstAiders: e.firstAiders, hospital: e.hospital, meetingPoint: e.meetingPoint, pin: e.pin, route: e.route, evacuation: e.evacuation, emergencyDriver: e.emergencyDriver, equipment: e.equipment, risks: e.risks }
    for (const badgeId of new Set(e.requirements.map((r) => r.badgeId))) await addBadge(badgeId)
  } catch (e) {
    problem.value = problemText(e)
  }
})

// Repeating. A new event can be made many times over, a week or more apart, up to a last day.
// One of a series is changed by itself, or with all that come after it.
const repeat = ref<0 | 1 | 2 | 4>(0)
const until = ref('')
const REPEATS = [{ value: 0 as const, label: 'Once' }, { value: 1 as const, label: 'Weekly' }, { value: 2 as const, label: '2 weeks' }, { value: 4 as const, label: '4 weeks' }]
/** The last day offered first: the end of June that closes the Scouting year the first day is in. */
const yearEnd = (day: string) => { const y = Number(day.slice(0, 4)); return `${day.slice(5) > '06-30' ? y + 1 : y}-06-30` }
// Who an event is for: youth with their families, adults (parents and Scouters, each for themselves), or leaders only.
const FOR_WHOM = [{ value: 'families', label: 'Youth and families' }, { value: 'adults', label: 'Adults: parents and Scouters' }, { value: 'leaders', label: 'Leaders only' }]
const forWhom = computed(() => (f.value.leadersOnly ? 'leaders' : f.value.adultsOnly ? 'adults' : 'families'))
function setForWhom(v: string | undefined) {
  f.value.leadersOnly = v === 'leaders'
  // An adult usually brings a partner or a guest.
  if (v === 'adults' && !f.value.adultsOnly) f.value.guestsAllowed = true
  f.value.adultsOnly = v === 'adults'
}

watch(() => [repeat.value, f.value.day], () => { if (repeat.value && f.value.day && (!until.value || until.value < f.value.day)) until.value = yearEnd(f.value.day) })
const repeats = computed(() => {
  if (!repeat.value || !f.value.day || !until.value) return null
  let n = 1, last = f.value.day
  for (let next = plusDays(last, repeat.value * 7); next <= until.value && n <= REPEAT_MAX; next = plusDays(next, repeat.value * 7)) { n++; last = next }
  return { n, last: new Date(`${last}T12:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) }
})
const later = ref(0)

// Reminders the tracker sends by itself, each once, at 9 in the morning on its day.
const went = ref<{ asked: string | null; reminded: string | null }>({ asked: null, reminded: null })
const DAYS_BEFORE = [1, 2, 3, 5, 7, 10, 14]
const moved = ref(false)
/** When a reminder set for that many days before would go, said back; or that its day has passed. */
function goes(daysBefore: number, sentAt: string | null) {
  if (sentAt && !moved.value) return `Sent ${new Date(sentAt).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}`
  if (!f.value.day) return ''
  const on = plusDays(f.value.day, -daysBefore)
  const today = toLocalInput(new Date().toISOString(), true)
  if (on < today) return 'That day has passed: nothing goes out'
  return `Goes ${on === today ? 'today' : new Date(`${on}T12:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}${on === today ? ', before 8 p.m.' : ' at 9 a.m.'}`
}
const following = ref(false)

// When it is: one date with a start and an end time; "More than one day" adds a last day, "All day" hides the times.
// A new event's end follows its start, by the type of event, until the leader sets the end themself.
const touched = ref({ start: false, end: false, counts: false, badges: false })
const isNew = props.id === undefined && copyOf === undefined
const plusDays = (day: string, n: number) => { const d = new Date(`${day}T12:00`); d.setDate(d.getDate() + n); return toLocalInput(d.toISOString(), true) }
const plusMinutes = (time: string, n: number) => { const [h, m] = time.split(':').map(Number); const t = Math.min(23 * 60 + 59, h! * 60 + m! + n); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` }
/** Ticking "More than one day" starts the last day at the day after. */
function spread() {
  if (f.value.manyDays && f.value.day && (!f.value.endDay || f.value.endDay <= f.value.day)) f.value.endDay = plusDays(f.value.day, 1)
}
watch(() => [f.value.kind, f.value.day, f.value.startTime], () => {
  const v = f.value
  // A last day never falls before the first.
  if (v.manyDays && v.day && v.endDay && v.endDay < v.day) v.endDay = v.day
  if (!isNew || touched.value.end || !v.kind) return
  if (v.kind === 'Deadline' || v.kind === 'Important Date') return void Object.assign(v, { allDay: true, manyDays: false })
  if (!v.startTime && !touched.value.start && (v.kind === 'Meeting' || v.kind === 'Camp')) v.startTime = '19:00'
  if (v.kind === 'Camp') Object.assign(v, { allDay: false, manyDays: true, endDay: v.day ? plusDays(v.day, 2) : '', endTime: '14:00' })
  else Object.assign(v, { allDay: false, manyDays: false, endDay: '', endTime: v.startTime ? plusMinutes(v.startTime, v.kind === 'Meeting' ? 90 : 120) : '' })
})
// What a new event starts with, by its type: the counts (a camp's nights from its dates, one hike, a service
// event's hours from its times) and the badge work a Senior Scouter has set as usual for the type. Each stops
// following the type once it is changed by hand.
const usual = ref<EventKindDefault[]>([])
const usualHere = computed(() => usual.value.find((u) => u.kind === f.value.kind))
const filled = ref('')
const setsUsual = computed(() => session.may('senior') || session.may('administer'))
watch(() => [f.value.kind, f.value.day, f.value.endDay, f.value.manyDays, f.value.startTime, f.value.endTime, f.value.allDay], () => {
  const v = f.value
  if (!isNew || touched.value.counts || !v.kind) return
  const last = v.manyDays && v.endDay ? v.endDay : v.day
  const nights = v.day ? Math.max(0, Math.round((Date.parse(`${last}T12:00`) - Date.parse(`${v.day}T12:00`)) / 86400000)) : 0
  const [h1, m1] = v.startTime.split(':').map(Number), [h2, m2] = v.endTime.split(':').map(Number)
  const hours = !v.allDay && !v.manyDays && v.startTime && v.endTime ? Math.max(0, Math.round(((h2! * 60 + m2! - (h1! * 60 + m1!)) / 60) * 2) / 2) : 0
  Object.assign(v, { nights: v.kind === 'Camp' ? Math.min(60, nights) : 0, hikes: v.kind === 'Hike' ? 1 : 0, serviceHours: v.kind === 'Community Service' ? hours : 0 })
}, { flush: 'post' })
watch(() => [f.value.kind, usual.value], async () => {
  if (!isNew || touched.value.badges || f.value.leadersOnly || f.value.adultsOnly) return
  const u = usualHere.value
  f.value.requirementIds = u ? u.requirements.map((r) => r.id) : []
  picked.value = []
  filled.value = u ? f.value.kind : ''
  for (const badgeId of new Set(u?.requirements.map((r) => r.badgeId) ?? [])) await addBadge(badgeId)
})
async function saveUsual() {
  const n = f.value.requirementIds.length
  if (!(await ask({ title: `The usual badge work for every ${f.value.kind}?`, body: n ? `Every new ${f.value.kind} in this section will start with the ${n} ${n === 1 ? 'requirement' : 'requirements'} ticked here. Each event can still be changed.` : `New ${f.value.kind} events in this section will start with no badge work.`, yes: 'Save as usual' }))) return
  try { usual.value = await api.saveEventDefault({ kind: f.value.kind, requirementIds: f.value.requirementIds }); toast(n ? `Saved as the usual badge work for a ${f.value.kind}.` : `A new ${f.value.kind} now starts with no badge work.`) } catch (e) { problem.value = problemText(e) }
}
/** How long it runs, said back: "1 h 30 min", "2 nights". */
const length = computed(() => {
  const v = f.value
  if (!v.day) return ''
  const last = v.manyDays && v.endDay ? v.endDay : v.day
  const nights = Math.round((Date.parse(`${last}T12:00`) - Date.parse(`${v.day}T12:00`)) / 86400000)
  if (nights > 0) return `${nights} ${nights === 1 ? 'night' : 'nights'}`
  if (v.allDay || !v.startTime || !v.endTime) return ''
  const [h1, m1] = v.startTime.split(':').map(Number), [h2, m2] = v.endTime.split(':').map(Number)
  const min = h2! * 60 + m2! - (h1! * 60 + m1!)
  return min > 0 ? [Math.floor(min / 60) ? `${Math.floor(min / 60)} h` : '', min % 60 ? `${min % 60} min` : ''].filter(Boolean).join(' ') : ''
})

// Badge work: pick a badge, then tick which of its requirements the event covers.
// Requirements met by a count (nights, hours) are not ticked: the numbers below add to them.
const catalogue = ref<BadgeSummary[]>([])
const picked = ref<BadgeDetail[]>([])
const adding = ref('')
const tickable = (b: BadgeDetail) => b.requirements.filter((r) => r.counts && !/^tally:/.test(r.autoLogic))
const choices = computed(() => catalogue.value.filter((b) => !picked.value.some((p) => p.id === b.id)))
const groups = computed(() => [
  { label: 'Outdoor Adventure Skills', badges: choices.value.filter((b) => b.oasSkill) },
  { label: 'Other badges', badges: choices.value.filter((b) => !b.oasSkill) },
])
async function addBadge(id: string) {
  adding.value = ''
  if (!id || picked.value.some((p) => p.id === id)) return
  try {
    picked.value = [...picked.value, await api.badge(id)]
  } catch (e) {
    problem.value = problemText(e)
  }
}
const has = (id: string) => f.value.requirementIds.includes(id)
const tick = (id: string, on: boolean) => (touched.value.badges = true, f.value.requirementIds = on ? [...f.value.requirementIds, id] : f.value.requirementIds.filter((r) => r !== id))
const count = (b: BadgeDetail) => tickable(b).filter((r) => has(r.id)).length
function all(b: BadgeDetail, on: boolean) {
  touched.value.badges = true
  const ids = new Set(tickable(b).map((r) => r.id))
  f.value.requirementIds = [...f.value.requirementIds.filter((r) => !ids.has(r)), ...(on ? ids : [])]
}
function drop(b: BadgeDetail) {
  all(b, false)
  picked.value = picked.value.filter((p) => p.id !== b.id)
}
const plain = (text: string) => withoutTags(text.replace(/\[\[?badge:[^\]|]*\|?([^\]]*)\]\]?/g, '$1').replace(/\*\*/g, ''))

// A number input's v-model gives a number once typed in, '' when empty.
const cents = (dollars: string | number) => (String(dollars).trim() ? Math.round(Number(dollars) * 100) : 0)

async function save() {
  const v = f.value
  const lastDay = v.manyDays && v.endDay ? v.endDay : v.day
  const startsAt = new Date(`${v.day}T${v.allDay ? '00:00' : v.startTime}`)
  const endsAt = v.allDay ? (lastDay !== v.day ? new Date(`${lastDay}T23:59`) : null) : v.endTime ? new Date(`${lastDay}T${v.endTime}`) : null
  if (Number.isNaN(startsAt.getTime())) return (problem.value = 'When does it start?')
  if (!v.allDay && v.manyDays && !endsAt) return (problem.value = 'When does it end? Give the last day and a time.')
  if (endsAt && endsAt <= startsAt) return (problem.value = v.manyDays ? 'It ends before it starts.' : 'It ends before it starts. Tick “More than one day” if it runs past midnight.')
  const input: EventInput = {
    title: v.title, kind: v.kind, startsAt: startsAt.toISOString(), endsAt: endsAt ? endsAt.toISOString() : null, allDay: v.allDay,
    location: v.location, status: v.status, description: v.description, leaderNotes: v.leaderNotes,
    costYouthCents: cents(v.costYouth), costLeaderCents: cents(v.costLeader), requirementIds: v.requirementIds,
    leadersOnly: v.leadersOnly, adultsOnly: v.adultsOnly && !v.leadersOnly, ...(copiedPlan ?? {}), guestsAllowed: v.guestsAllowed && !v.noAttendance, costGuestCents: v.guestsAllowed ? cents(v.costGuest) : 0, noAttendance: v.noAttendance, riskTier: v.riskTier, signupsOpen: v.signupsOpen && !v.noAttendance, areas: v.areas as EventInput['areas'], ledBy: v.ledBy, lead: v.lead, aims: v.aims,
    nights: Number(v.nights) || 0, hikes: Number(v.hikes) || 0, serviceHours: Number(v.serviceHours) || 0,
    alsoSections: shared.value.map((s) => s.id),
    sectionCosts: shared.value.filter((s) => otherCost.value[s.id]?.on).map((s) => ({ sectionId: s.id, youthCents: cents(otherCost.value[s.id]!.youth), leaderCents: cents(otherCost.value[s.id]!.leader) })),
    askAgainDays: v.askAgain && v.signupsOpen && !v.noAttendance ? v.askAgainDays : null, remindGoing: v.remindGoing && !v.noAttendance,
    ...(props.id === undefined && repeat.value ? { repeat: { weeks: repeat.value, until: until.value } } : {}),
  }
  if (props.id === undefined && repeat.value && (!repeats.value || repeats.value.n < 2)) return (problem.value = 'The last day is before the second one would be. Choose a later last day.')
  if (repeats.value && repeats.value.n > REPEAT_MAX) return (problem.value = `That would make more than ${REPEAT_MAX} events. Choose an earlier last day.`)
  busy.value = true
  problem.value = ''
  try {
    if (props.id === undefined) {
      const { id, made } = await api.addEvent(input)
      if (made > 1) toast(`${made} events made.`)
      await router.replace(made > 1 ? '/calendar' : `/events/${id}`)
    } else {
      const { id } = await api.saveEvent(props.id, input, following.value && later.value > 0)
      if (following.value && later.value > 0) toast(`Changed this one and the ${later.value} after it.`)
      await router.replace(`/events/${id}`)
    }
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}

async function remove() {
  const all = following.value && later.value > 0
  if (props.id === undefined || !(await ask(all
    ? { title: `Remove ${f.value.title} and the ${later.value} after it?`, body: 'Their answers go with them. Any with attendance, payments or forms on record is cancelled and kept.', yes: `Remove ${later.value + 1}`, danger: true }
    : { title: `Remove ${f.value.title}?`, body: 'Its answers and attendance go with it.', yes: 'Remove', danger: true }))) return
  try {
    await api.removeEvent(props.id, all)
    await router.replace('/calendar')
  } catch (e) {
    problem.value = problemText(e)
  }
}
</script>

<template>
  <RouterLink :to="id === undefined ? '/calendar' : `/events/${id}`" class="ui-back">← {{ id === undefined ? 'Calendar' : 'Event' }}</RouterLink>
  <form class="form" @submit.prevent="save">
    <UiPageHeading :title="id === undefined ? `Add event${session.inSection}` : 'Edit event'" />
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div class="row">
      <UiInput v-model="f.title" required maxlength="120" label="Title" />
      <UiField v-slot="fl" label="Type"><select :id="fl.id" class="ui-input" v-model="f.kind" required>
          <option v-if="f.kind && !EVENT_KINDS.includes(f.kind as (typeof EVENT_KINDS)[number])" :value="f.kind">{{ f.kind }}</option>
          <option v-for="k in EVENT_KINDS" :key="k" :value="k">{{ k }}</option>
        </select></UiField>
    </div>
    <div class="row">
      <UiInput v-model="f.day" type="date" required @input="moved = true" :label="`${f.manyDays ? 'First day' : 'Date'}`" />
      <UiInput v-if="!f.allDay" v-model="f.startTime" type="time" required @input="touched.start = true" label="Starts" />
      <UiInput v-if="f.manyDays" v-model="f.endDay" type="date" :min="f.day" required @input="touched.end = true" label="Last day" />
      <UiInput v-if="!f.allDay" v-model="f.endTime" type="time" :required="f.manyDays" @input="touched.end = true" label="Ends" />
    </div>
    <div class="row">
      <label class="ui-check"><input v-model="f.manyDays" type="checkbox" @change="touched.end = true; spread()" /><span>More than one day</span></label>
      <label class="ui-check"><input v-model="f.allDay" type="checkbox" @change="touched.end = true" /><span>All day</span></label>
      <span v-if="length" class="quiet small">{{ length }}</span>
    </div>
    <div v-if="id === undefined && !f.manyDays" class="repeat">
      <div class="ui-field"><span class="repeat-label">Repeats</span><UiSegmented v-model="repeat" label="Repeats" :options="REPEATS" /></div>
      <template v-if="repeat">
        <UiInput v-model="until" type="date" :min="f.day" required label="Last day" />
        <span v-if="repeats" class="quiet small" role="status">{{ repeats.n > REPEAT_MAX ? `More than ${REPEAT_MAX}: choose an earlier last day` : `${repeats.n} events, the last on ${repeats.last}` }}</span>
      </template>
    </div>
    <div class="row">
      <UiInput v-model="f.location" maxlength="200" label="Where" :required="false" />
      <UiField v-slot="fl" label="Status"><select :id="fl.id" class="ui-input" v-model="f.status">
          <option value="scheduled">On</option>
          <option value="tentative">Tentative</option>
          <option value="cancelled">Cancelled</option>
        </select></UiField>
    </div>
    <div class="row">
      <UiInput v-if="!f.leadersOnly && !f.adultsOnly" v-model="f.costYouth" type="number" min="0" step="0.01" label="Cost ($)" :required="false" />
      <UiInput v-model="f.costLeader" type="number" min="0" step="0.01" :label="`${f.leadersOnly || f.adultsOnly ? 'Cost ($)' : 'Leaders ($)'}`" :required="false" />
      <UiInput v-if="f.guestsAllowed && !f.noAttendance" v-model="f.costGuest" type="number" min="0" step="0.01" label="Each guest ($)" :required="false" />
    </div>
    <div class="row">
      <UiSelect :model-value="forWhom" label="Who it is for" :options="FOR_WHOM" @update:model-value="setForWhom" />
    </div>
    <fieldset v-if="others.length" class="sections">
      <legend>Which sections</legend>
      <div class="row">
        <label v-for="s in sections" :key="s.id" class="ui-check"><input v-if="s.id === owner" type="checkbox" checked disabled /><input v-else v-model="also" type="checkbox" :value="s.id" /><span>{{ s.name }}<template v-if="s.id === owner"> (runs it)</template></span></label>
        <UiButton variant="link" @click="allSections(!everySection)">{{ everySection ? 'Only ' + (sections.find((s) => s.id === owner)?.name ?? 'this one') : 'All sections' }}</UiButton>
      </div>
      <p v-if="shared.length" class="quiet small">{{ f.leadersOnly ? 'The Scouters of each section ticked are asked.' : f.adultsOnly ? 'The parents and Scouters of each section ticked are asked.' : 'It is on each of these sections’ calendars, and their families are asked.' }} Only {{ sections.find((s) => s.id === owner)?.name }} can change the event.</p>
      <template v-if="!f.noAttendance">
        <div v-for="s in shared" :key="s.id" class="row other-cost">
          <UiCheck v-model="costOf(s.id).on">{{ s.name }} pay a different amount</UiCheck>
          <template v-if="costOf(s.id).on">
            <UiInput v-if="!f.leadersOnly && !f.adultsOnly" v-model="costOf(s.id).youth" type="number" min="0" step="0.01" :label="`${s.name} ($)`" :required="false" />
            <UiInput v-model="costOf(s.id).leader" type="number" min="0" step="0.01" :label="f.leadersOnly || f.adultsOnly ? `${s.name} ($)` : `${s.name} leaders ($)`" :required="false" />
          </template>
        </div>
      </template>
    </fieldset>
    <div class="row">
      <UiCheck v-if="!f.noAttendance" v-model="f.signupsOpen">{{ f.leadersOnly ? 'Leaders can answer' : f.adultsOnly ? 'Parents and Scouters can answer' : 'Families can answer' }}</UiCheck>
      <UiCheck v-if="!f.noAttendance" v-model="f.guestsAllowed">Guests can come</UiCheck>
      <UiCheck v-model="f.noAttendance">A date to remember: nobody attends</UiCheck>
    </div>
    <fieldset v-if="!f.noAttendance" class="reminders">
      <legend>Reminders sent for you</legend>
      <div v-if="f.signupsOpen" class="remind">
        <UiCheck v-model="f.askAgain">Ask again those who have not answered</UiCheck>
        <template v-if="f.askAgain">
          <select v-model.number="f.askAgainDays" class="ui-input short" aria-label="How long before">
            <option v-for="d in DAYS_BEFORE" :key="d" :value="d">{{ d === 1 ? 'the day before' : d === 7 ? 'a week before' : d === 14 ? '2 weeks before' : `${d} days before` }}</option>
          </select>
          <span class="quiet small" role="status">{{ goes(f.askAgainDays, went.asked) }}</span>
        </template>
      </div>
      <div class="remind">
        <UiCheck v-model="f.remindGoing">Remind those going, the day before</UiCheck>
        <span v-if="f.remindGoing" class="quiet small" role="status">{{ goes(1, went.reminded) }}</span>
      </div>
      <p v-if="id === undefined && repeat && (f.askAgain || f.remindGoing)" class="quiet small">Each of the repeating events gets its own.</p>
    </fieldset>
    <fieldset v-if="!f.noAttendance" class="risk">
      <legend>How risky is it?</legend>
      <label v-for="r in RISK_TIERS" :key="r.value" class="check" :data-risk="r.value"><input v-model="f.riskTier" type="radio" name="risk-tier" :value="r.value" /> <span><strong>{{ r.label }}</strong> <span class="quiet">{{ r.means }}</span></span></label>
      <label class="check"><input v-model="f.riskTier" type="radio" name="risk-tier" value="" /> <span class="quiet">Not said</span></label>
    </fieldset>
    <UiTextarea v-model="f.description" :rows="5" maxlength="10000" label="Description" :required="false" />
    <UiTextarea v-model="f.leaderNotes" :rows="3" maxlength="10000" label="Leader notes" :required="false" />
    <fieldset>
      <legend>Plan</legend>
      <UiTextarea v-model="f.aims" :rows="2" maxlength="1000" label="What we want to get out of it" :required="false" />
      <div class="row">
        <UiField v-slot="fl" label="Planned by"><select :id="fl.id" class="ui-input" v-model="f.ledBy">
            <option value="">Not said</option>
            <option v-for="(label, key) in LED_BY" :key="key" :value="key">{{ label }}</option>
          </select></UiField>
        <UiInput v-model="f.lead" maxlength="100" :placeholder="`A ${session.words.group}, or names`" label="Who took the lead" :required="false" />
      </div>
      <div class="areas" role="group" aria-label="Program Areas">
        <strong>Program Areas</strong>
        <label v-for="a in PROGRAM_AREAS" :key="a.id" class="ui-check"><input v-model="f.areas" type="checkbox" :value="a.id" /><span>{{ a.name }}</span></label>
      </div>
    </fieldset>
    <fieldset v-if="!f.leadersOnly && !f.adultsOnly">
      <legend>Badge work</legend>
      <p v-if="filled && filled === f.kind && !touched.badges" class="quiet small" role="status">Filled in with the usual badge work for a {{ f.kind }}. Change it to suit this one.</p>
      <div v-for="b in picked" :key="b.id" class="badge-pick">
        <div class="heading">
          <strong>{{ b.name }} <span class="count">{{ count(b) }} of {{ tickable(b).length }}</span></strong>
          <UiButton variant="link" @click="drop(b)">Remove</UiButton>
        </div>
        <label class="ui-check"><input type="checkbox" :checked="count(b) === tickable(b).length" @change="all(b, ($event.target as HTMLInputElement).checked)" /><span>All of it</span></label>
        <ul class="plain-checks">
          <li v-for="r in tickable(b)" :key="r.id">
            <label class="check"><input type="checkbox" :checked="has(r.id)" @change="tick(r.id, ($event.target as HTMLInputElement).checked)" /> <span><strong>{{ r.code }}</strong> {{ plain(r.text) }}</span></label>
          </li>
        </ul>
      </div>
      <UiField v-slot="fl" label="Add a badge"><select :id="fl.id" class="ui-input" v-model="adding" @change="touched.badges = true; addBadge(adding)">
          <option value="">Choose…</option>
          <optgroup v-for="g in groups" :key="g.label" :label="g.label">
            <option v-for="b in g.badges" :key="b.id" :value="b.id">{{ b.name }}</option>
          </optgroup>
        </select></UiField>
      <p v-if="setsUsual && f.kind && (f.requirementIds.length || usualHere)"><UiButton variant="link" @click="saveUsual">{{ f.requirementIds.length ? `Make this the usual badge work for every ${f.kind}` : `Clear the usual badge work for a ${f.kind}` }}</UiButton></p>
    </fieldset>
    <fieldset v-if="!f.leadersOnly && !f.adultsOnly">
      <legend>Counts for each youth who comes</legend>
      <div class="row">
        <UiInput v-model.number="f.nights" type="number" min="0" max="60" step="1" label="Nights at camp" :required="false" @input="touched.counts = true" />
        <UiInput v-model.number="f.hikes" type="number" min="0" max="20" step="1" label="Hikes" :required="false" @input="touched.counts = true" />
        <UiInput v-model.number="f.serviceHours" type="number" min="0" max="200" step="0.5" label="Service hours" :required="false" @input="touched.counts = true" />
      </div>
    </fieldset>
    <p v-if="id !== undefined && !f.noAttendance" class="quiet small">The emergency response plan has its own page: <RouterLink :to="`/events/${id}/plan`">open it</RouterLink> after saving.</p>
    <UiSegmented v-if="id !== undefined && later" v-model="following" label="What to change" :options="[{ value: false, label: 'Only this one' }, { value: true, label: `This and the ${later} after it` }]" />
    <div class="row">
      <UiButton type="submit" :disabled="busy">{{ busy ? 'Saving…' : following && later ? `Save ${later + 1} events` : 'Save' }}</UiButton>
      <UiButton v-if="id !== undefined" variant="link" @click="remove">{{ following && later ? `Remove ${later + 1} events` : 'Remove event' }}</UiButton>
    </div>
  </form>
</template>

<style scoped>
.repeat { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2) var(--space-4); margin: var(--space-3) 0; }
.repeat .ui-field { margin: 0; }
.repeat-label { font-weight: 600; font-size: 0.9rem; }
.repeat > span { padding-bottom: var(--space-3); }
.remind { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); min-height: 2.75rem; }
.remind .ui-input { width: auto; }
.sections .row { align-items: center; }
.other-cost { align-items: end; }
.risk { display: grid; gap: var(--space-1); }
.risk [data-risk] { border-left: 4px solid var(--line); padding-left: var(--space-2); }
.risk [data-risk=green] { border-color: var(--ok); }
.risk [data-risk=yellow] { border-color: #b7791f; }
.risk [data-risk=red] { border-color: var(--problem); }
</style>
