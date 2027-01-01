<script setup lang="ts">
import { UiButton, UiEmpty, UiNotice, UiPageHeading, UiSegmented, UiTag, toast } from '../ui'
import { computed, onMounted, ref } from 'vue'
import { staff, type Birthday, type EventSummary } from 'shared'
import { api, problemText } from '../api'
import { month, when } from '../lib/dates'
import { useSession } from '../stores/session'
import MonthGrid from '../components/MonthGrid.vue'

const session = useSession()

const events = ref<EventSummary[]>([])
const birthdays = ref<Birthday[]>([])
const problem = ref('')
const past = ref(false)
const VIEW = 'tracker.calendarView'
const view = ref<'month' | 'list'>(localStorage.getItem(VIEW) === 'list' ? 'list' : 'month')
const setView = (v: 'month' | 'list') => { view.value = v; localStorage.setItem(VIEW, v) }
// A Scouter in more than one section: all of them on one calendar, each in its colour.
const ALL = 'tracker.calendarAll'
const offered = computed(() => session.many && staff(session.me?.role))
const all = ref(offered.value && localStorage.getItem(ALL) === '1')
// The calendar as a file for a phone's or a computer's own calendar. It is a copy made now: getting it again brings changes.
const fetching = ref(false)
async function calendarFile() {
  fetching.value = true
  try {
    const url = URL.createObjectURL(await api.calendarFile(all.value))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'scouts-calendar.ics' })
    document.body.append(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    toast('Open the file to add the events to your calendar. Get it again later to pick up changes.')
  } catch (e) { problem.value = problemText(e) }
  fetching.value = false
}
async function setAll(on: boolean) {
  all.value = on
  localStorage.setItem(ALL, on ? '1' : '0')
  try { events.value = await api.events(on) } catch (e) { problem.value = problemText(e) }
}
const sectionOf = (e: EventSummary) => session.sections.find((s) => s.id === (e.sections.find((x) => x === session.me?.section) ?? e.sections[0]))
// Suggested events: the link is there only when there are some, and stands out while one waits for an answer.
const suggested = ref({ all: 0, waiting: 0 })
onMounted(async () => {
  if (!(session.me?.role === 'leader' || session.schedules || session.suggests)) return
  const list = await api.proposals().catch(() => [])
  suggested.value = { all: list.length, waiting: list.filter((x) => x.status === 'waiting').length }
})
onMounted(async () => {
  try {
    events.value = await api.events(all.value)
    if (session.seesRoster) birthdays.value = await api.birthdays().catch(() => [])
  } catch (e) {
    problem.value = problemText(e)
  }
})

const now = Date.now()
const ended = (e: EventSummary) => new Date(e.endsAt ?? e.startsAt).getTime() < now
// Searching the list: every word typed must be in the title, the place, the kind or the month.
const q = ref('')
const words = computed(() => q.value.toLowerCase().split(/\s+/).filter(Boolean))
const matches = (e: EventSummary) => { const text = `${e.title} ${e.location ?? ''} ${e.kind ?? ''} ${month(e.startsAt)}`.toLowerCase(); return words.value.every((w) => text.includes(w)) }
const found = computed(() => (words.value.length ? events.value.filter(matches) : events.value))
const shown = computed(() => (past.value ? found.value.filter(ended).reverse() : found.value.filter((e) => !ended(e))))
/** While searching: how many matches are on the other side (past or upcoming). */
const elsewhere = computed(() => (words.value.length ? found.value.length - shown.value.length : 0))
const months = computed(() => {
  const groups: { month: string; events: EventSummary[] }[] = []
  for (const e of shown.value) {
    const m = month(e.startsAt)
    if (groups.at(-1)?.month !== m) groups.push({ month: m, events: [] })
    groups.at(-1)!.events.push(e)
  }
  return groups
})
const ANSWER = { yes: 'Going', no: 'Not going', maybe: 'Maybe' } as const
</script>

<template>
  <UiPageHeading title="Calendar">
    <UiSegmented :model-value="view" label="Show as" :options="[{ value: 'month', label: 'Month' }, { value: 'list', label: 'List' }]" @update:model-value="setView($event as 'month' | 'list')" />
    <UiSegmented v-if="offered" :model-value="all" label="Which sections" :options="[{ value: false, label: session.section?.name ?? '' }, { value: true, label: 'All my sections' }]" @update:model-value="setAll(!!$event)" />
    <UiSegmented v-if="view === 'list'" v-model="past" label="Which events" :options="[{ value: false, label: 'Upcoming' }, { value: true, label: 'Past' }]" />
    <UiButton variant="soft" :busy="fetching" @click="calendarFile">Calendar file</UiButton>
    <UiButton v-if="session.schedules" to="/events/new">Add event</UiButton>
    <UiButton v-else-if="session.suggests" to="/suggest">Suggest an event</UiButton>
  </UiPageHeading>
  <UiNotice v-if="suggested.waiting" tone="info" class="no-print"><strong>{{ suggested.waiting }}</strong> {{ suggested.waiting === 1 ? 'suggested event is' : 'suggested events are' }} waiting for an answer. <RouterLink to="/suggestions">See {{ suggested.waiting === 1 ? 'it' : 'them' }}</RouterLink></UiNotice>
  <p v-else-if="suggested.all" class="small no-print"><RouterLink to="/suggestions">{{ session.me?.role === 'youth' ? 'Events you suggested' : `Events suggested by ${session.words.youth}s` }} ({{ suggested.all }})</RouterLink></p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <p v-if="all" class="section-key small" aria-label="Colours"><span v-for="s in session.sections" :key="s.id" :data-section="s.key"><i aria-hidden="true" />{{ s.name }}</span></p>
  <MonthGrid v-if="view === 'month'" :events="events" :birthdays="birthdays" :sections="all ? session.sections : undefined" :section="session.me?.section" />
  <template v-else>
  <div class="search no-print">
    <input v-model="q" class="ui-input" type="search" placeholder="Search events" aria-label="Search events" />
    <span v-if="words.length" class="quiet small" role="status">{{ shown.length }} found<template v-if="elsewhere">. <UiButton variant="link" @click="past = !past">{{ elsewhere }} more in {{ past ? 'upcoming' : 'past' }}</UiButton></template></span>
  </div>
  <section v-for="g in months" :key="g.month" :aria-label="g.month">
    <h2>{{ g.month }}</h2>
    <ul class="events">
      <li v-for="e in g.events" :key="e.id" :class="{ cancelled: e.status === 'cancelled' }">
        <RouterLink :to="`/events/${e.id}`" class="event-title">{{ e.title }}</RouterLink>
        <UiTag v-if="e.status !== 'scheduled'" :tone="e.status === 'cancelled' ? 'neutral' : 'warn'">{{ e.status === 'cancelled' ? 'Cancelled' : 'Tentative' }}</UiTag>
        <UiTag v-if="e.leadersOnly">Leaders only</UiTag><UiTag v-else-if="e.adultsOnly">Adults</UiTag>
        <UiTag v-if="all && sectionOf(e)" tone="section" :data-section="sectionOf(e)!.key">{{ sectionOf(e)!.name }}</UiTag>
        <div class="quiet">{{ when(e.startsAt, e.endsAt, e.allDay) }}<template v-if="e.location"> · {{ e.location }}</template><template v-if="e.kind"> · {{ e.kind }}</template></div>
        <div v-if="e.counts && (e.counts.yes || e.counts.attended)" class="quiet small">{{ past ? `${e.counts.attended} came` : `${e.counts.yes} going` }}</div>
        <div v-for="m in e.mine" :key="m.memberId" class="small">
          {{ session.me?.role === 'youth' ? 'You' : m.firstName }}: {{ past ? (m.attended ? 'came' : 'did not come') : m.answer ? ANSWER[m.answer] : 'no answer yet' }}
        </div>
      </li>
    </ul>
  </section>
  <UiEmpty v-if="events.length && !months.length" :title="words.length ? `No ${past ? 'past' : 'upcoming'} events match “${q}”` : past ? 'Nothing in the past yet' : 'Nothing coming up'" />
  </template>
</template>

<style scoped>
.search { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: var(--space-3) 0; }
.search input { flex: 1 1 14rem; max-width: 26rem; }
</style>
