<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { EVENT_KINDS, LED_BY, PROGRAM_AREAS, type BadgeDetail, type BadgeSummary, type EventInput, type EventPlanInput } from 'shared'
import { api, problemText } from '../api'
import { toLocalInput } from '../lib/dates'
import { useSession } from '../stores/session'

const session = useSession()

const props = defineProps<{ id?: number }>()
const router = useRouter()
// /events/new?from=12 starts from a copy of event 12.
const copyOf = Number(useRoute().query.from) || undefined
// A copy starts with the other outing's emergency response plan; an event being edited keeps its own, which has its own page.
let copiedPlan: EventPlanInput | null = null
const problem = ref('')
const busy = ref(false)

// The form keeps what the inputs show; save() turns it into an EventInput.
const f = ref({
  title: '', kind: '', allDay: false, day: '', startTime: '', endTime: '', manyDays: false, endDay: '', location: '', status: 'scheduled' as EventInput['status'],
  description: '', leaderNotes: '', costYouth: '', costLeader: '', signupsOpen: true, requirementIds: [] as string[], nights: 0, hikes: 0, serviceHours: 0,
  leadersOnly: false, guestsAllowed: false, costGuest: '', noAttendance: false, areas: [] as string[], ledBy: '' as NonNullable<EventInput['ledBy']>, lead: '', aims: '',
})

onMounted(async () => {
  try {
    catalogue.value = await api.badges()
    if (props.id === undefined && copyOf === undefined) return
    const e = await api.event((props.id ?? copyOf)!)
    f.value = {
      title: e.title, kind: e.kind, allDay: e.allDay, day: toLocalInput(e.startsAt, true), startTime: toLocalInput(e.startsAt).slice(11), endTime: toLocalInput(e.endsAt).slice(11),
      manyDays: !!e.endsAt && toLocalInput(e.endsAt, true) !== toLocalInput(e.startsAt, true), endDay: toLocalInput(e.endsAt, true), location: e.location, status: e.status,
      description: e.description, leaderNotes: e.leaderNotes ?? '', costYouth: e.costYouthCents ? String(e.costYouthCents / 100) : '',
      costLeader: e.costLeaderCents ? String(e.costLeaderCents / 100) : '', signupsOpen: e.signupsOpen, requirementIds: e.requirements.map((r) => r.id), nights: e.nights, hikes: e.hikes, serviceHours: e.serviceHours,
      leadersOnly: e.leadersOnly, guestsAllowed: e.guestsAllowed, costGuest: e.costGuestCents ? String(e.costGuestCents / 100) : '', noAttendance: e.noAttendance, areas: [...e.areas], ledBy: e.ledBy as NonNullable<EventInput['ledBy']>, lead: e.lead, aims: e.aims,
    }
    if (props.id === undefined) copiedPlan = { firstAiders: e.firstAiders, hospital: e.hospital, meetingPoint: e.meetingPoint, pin: e.pin, route: e.route, evacuation: e.evacuation, emergencyDriver: e.emergencyDriver, equipment: e.equipment, risks: e.risks }
    for (const badgeId of new Set(e.requirements.map((r) => r.badgeId))) await addBadge(badgeId)
  } catch (e) {
    problem.value = problemText(e)
  }
})

// When it is: one date with a start and an end time; "More than one day" adds a last day, "All day" hides the times.
// A new event's end follows its start, by the type of event, until the leader sets the end themself.
const touched = ref({ start: false, end: false })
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
const tick = (id: string, on: boolean) => (f.value.requirementIds = on ? [...f.value.requirementIds, id] : f.value.requirementIds.filter((r) => r !== id))
const count = (b: BadgeDetail) => tickable(b).filter((r) => has(r.id)).length
function all(b: BadgeDetail, on: boolean) {
  const ids = new Set(tickable(b).map((r) => r.id))
  f.value.requirementIds = [...f.value.requirementIds.filter((r) => !ids.has(r)), ...(on ? ids : [])]
}
function drop(b: BadgeDetail) {
  all(b, false)
  picked.value = picked.value.filter((p) => p.id !== b.id)
}
const plain = (text: string) => text.replace(/\[\[?badge:[^\]|]*\|?([^\]]*)\]\]?/g, '$1').replace(/\*\*/g, '').replace(/<[^>]*>/g, '')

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
    leadersOnly: v.leadersOnly, ...(copiedPlan ?? {}), guestsAllowed: v.guestsAllowed && !v.noAttendance, costGuestCents: v.guestsAllowed ? cents(v.costGuest) : 0, noAttendance: v.noAttendance, signupsOpen: v.signupsOpen && !v.noAttendance, areas: v.areas as EventInput['areas'], ledBy: v.ledBy, lead: v.lead, aims: v.aims,
    nights: Number(v.nights) || 0, hikes: Number(v.hikes) || 0, serviceHours: Number(v.serviceHours) || 0,
  }
  busy.value = true
  problem.value = ''
  try {
    const { id } = props.id === undefined ? await api.addEvent(input) : await api.saveEvent(props.id, input)
    await router.replace(`/events/${id}`)
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}

async function remove() {
  if (props.id === undefined || !confirm(`Remove ${f.value.title}, with its answers and attendance?`)) return
  try {
    await api.removeEvent(props.id)
    await router.replace('/calendar')
  } catch (e) {
    problem.value = problemText(e)
  }
}
</script>

<template>
  <p><RouterLink :to="id === undefined ? '/calendar' : `/events/${id}`">← {{ id === undefined ? 'Calendar' : 'Event' }}</RouterLink></p>
  <form class="form" @submit.prevent="save">
    <h1>{{ id === undefined ? `Add event${session.inSection}` : 'Edit event' }}</h1>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="row">
      <label class="grow">Title<input v-model="f.title" required maxlength="120" /></label>
      <label>Type
        <select v-model="f.kind" required>
          <option v-if="f.kind && !EVENT_KINDS.includes(f.kind as (typeof EVENT_KINDS)[number])" :value="f.kind">{{ f.kind }}</option>
          <option v-for="k in EVENT_KINDS" :key="k" :value="k">{{ k }}</option>
        </select>
      </label>
    </div>
    <div class="row">
      <label>{{ f.manyDays ? 'First day' : 'Date' }}<input v-model="f.day" type="date" required /></label>
      <label v-if="!f.allDay">Starts<input v-model="f.startTime" type="time" required @input="touched.start = true" /></label>
      <label v-if="f.manyDays">Last day<input v-model="f.endDay" type="date" :min="f.day" required @input="touched.end = true" /></label>
      <label v-if="!f.allDay">Ends<input v-model="f.endTime" type="time" :required="f.manyDays" @input="touched.end = true" /></label>
    </div>
    <div class="row">
      <label class="check"><input v-model="f.manyDays" type="checkbox" @change="touched.end = true; spread()" /> More than one day</label>
      <label class="check"><input v-model="f.allDay" type="checkbox" @change="touched.end = true" /> All day</label>
      <span v-if="length" class="quiet small">{{ length }}</span>
    </div>
    <div class="row">
      <label class="grow">Where<input v-model="f.location" maxlength="200" /></label>
      <label>Status
        <select v-model="f.status">
          <option value="scheduled">On</option>
          <option value="tentative">Tentative</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>
    </div>
    <div class="row">
      <label v-if="!f.leadersOnly">Cost ($)<input v-model="f.costYouth" type="number" min="0" step="0.01" class="short" /></label>
      <label>{{ f.leadersOnly ? 'Cost ($)' : 'Leaders ($)' }}<input v-model="f.costLeader" type="number" min="0" step="0.01" class="short" /></label>
      <label v-if="f.guestsAllowed && !f.noAttendance">Each guest ($)<input v-model="f.costGuest" type="number" min="0" step="0.01" class="short" /></label>
    </div>
    <div class="row">
      <label v-if="!f.noAttendance" class="check"><input v-model="f.signupsOpen" type="checkbox" /> {{ f.leadersOnly ? 'Leaders can answer' : 'Families can answer' }}</label>
      <label v-if="!f.noAttendance" class="check"><input v-model="f.guestsAllowed" type="checkbox" /> Guests can come</label>
      <label class="check"><input v-model="f.leadersOnly" type="checkbox" /> Leaders only: families and youth do not see it</label>
      <label class="check"><input v-model="f.noAttendance" type="checkbox" /> A date to remember: nobody attends</label>
    </div>
    <label>Description<textarea v-model="f.description" rows="5" maxlength="10000" /></label>
    <label>Leader notes<textarea v-model="f.leaderNotes" rows="3" maxlength="10000" /></label>
    <fieldset>
      <legend>Plan</legend>
      <label>What we want to get out of it<textarea v-model="f.aims" rows="2" maxlength="1000" /></label>
      <div class="row">
        <label>Planned by
          <select v-model="f.ledBy">
            <option value="">Not said</option>
            <option v-for="(label, key) in LED_BY" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label class="grow">Who took the lead<input v-model="f.lead" maxlength="100" :placeholder="`A ${session.words.group}, or names`" /></label>
      </div>
      <div class="areas" role="group" aria-label="Program Areas">
        <strong>Program Areas</strong>
        <label v-for="a in PROGRAM_AREAS" :key="a.id" class="check"><input v-model="f.areas" type="checkbox" :value="a.id" /> {{ a.name }}</label>
      </div>
    </fieldset>
    <fieldset v-if="!f.leadersOnly">
      <legend>Badge work</legend>
      <div v-for="b in picked" :key="b.id" class="badge-pick">
        <div class="heading">
          <strong>{{ b.name }} <span class="count">{{ count(b) }} of {{ tickable(b).length }}</span></strong>
          <button type="button" class="link" @click="drop(b)">Remove</button>
        </div>
        <label class="check"><input type="checkbox" :checked="count(b) === tickable(b).length" @change="all(b, ($event.target as HTMLInputElement).checked)" /> All of it</label>
        <ul class="plain-checks">
          <li v-for="r in tickable(b)" :key="r.id">
            <label class="check"><input type="checkbox" :checked="has(r.id)" @change="tick(r.id, ($event.target as HTMLInputElement).checked)" /> <span><strong>{{ r.code }}</strong> {{ plain(r.text) }}</span></label>
          </li>
        </ul>
      </div>
      <label>Add a badge
        <select v-model="adding" @change="addBadge(adding)">
          <option value="">Choose…</option>
          <optgroup v-for="g in groups" :key="g.label" :label="g.label">
            <option v-for="b in g.badges" :key="b.id" :value="b.id">{{ b.name }}</option>
          </optgroup>
        </select>
      </label>
    </fieldset>
    <fieldset v-if="!f.leadersOnly">
      <legend>Counts for each youth who comes</legend>
      <div class="row">
        <label>Nights at camp<input v-model.number="f.nights" type="number" min="0" max="60" step="1" class="short" /></label>
        <label>Hikes<input v-model.number="f.hikes" type="number" min="0" max="20" step="1" class="short" /></label>
        <label>Service hours<input v-model.number="f.serviceHours" type="number" min="0" max="200" step="0.5" class="short" /></label>
      </div>
    </fieldset>
    <p v-if="id !== undefined && !f.noAttendance" class="quiet small">The emergency response plan has its own page: <RouterLink :to="`/events/${id}/plan`">open it</RouterLink> after saving.</p>
    <div class="row">
      <button type="submit" :disabled="busy">{{ busy ? 'Saving…' : 'Save' }}</button>
      <button v-if="id !== undefined" type="button" class="link" @click="remove">Remove event</button>
    </div>
  </form>
</template>
