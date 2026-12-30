<script setup lang="ts">
import { UiButton, UiEmpty, UiNotice, UiPageHeading, UiSegmented, UiTag } from '../ui'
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
async function setAll(on: boolean) {
  all.value = on
  localStorage.setItem(ALL, on ? '1' : '0')
  try { events.value = await api.events(on) } catch (e) { problem.value = problemText(e) }
}
const sectionOf = (e: EventSummary) => session.sections.find((s) => s.id === (e.sections.find((x) => x === session.me?.section) ?? e.sections[0]))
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
const shown = computed(() => (past.value ? events.value.filter(ended).reverse() : events.value.filter((e) => !ended(e))))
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
    <UiButton v-if="session.schedules" to="/events/new">Add event</UiButton>
    <UiButton v-else-if="session.suggests" to="/suggest">Suggest an event</UiButton>
  </UiPageHeading>
  <p v-if="session.me?.role === 'leader' || session.schedules || session.suggests" class="small no-print"><RouterLink to="/suggestions">{{ session.me?.role === 'youth' ? 'Events you suggested' : `Events suggested by ${session.words.youth}s` }}</RouterLink></p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <p v-if="all" class="section-key small" aria-label="Colours"><span v-for="s in session.sections" :key="s.id" :data-section="s.key"><i aria-hidden="true" />{{ s.name }}</span></p>
  <MonthGrid v-if="view === 'month'" :events="events" :birthdays="birthdays" :sections="all ? session.sections : undefined" :section="session.me?.section" />
  <template v-else>
  <section v-for="g in months" :key="g.month" :aria-label="g.month">
    <h2>{{ g.month }}</h2>
    <ul class="events">
      <li v-for="e in g.events" :key="e.id" :class="{ cancelled: e.status === 'cancelled' }">
        <RouterLink :to="`/events/${e.id}`" class="event-title">{{ e.title }}</RouterLink>
        <UiTag v-if="e.status !== 'scheduled'" :tone="e.status === 'cancelled' ? 'neutral' : 'warn'">{{ e.status === 'cancelled' ? 'Cancelled' : 'Tentative' }}</UiTag>
        <UiTag v-if="e.leadersOnly">Leaders only</UiTag>
        <UiTag v-if="all && sectionOf(e)" tone="section" :data-section="sectionOf(e)!.key">{{ sectionOf(e)!.name }}</UiTag>
        <div class="quiet">{{ when(e.startsAt, e.endsAt, e.allDay) }}<template v-if="e.location"> · {{ e.location }}</template><template v-if="e.kind"> · {{ e.kind }}</template></div>
        <div v-if="e.counts && (e.counts.yes || e.counts.attended)" class="quiet small">{{ past ? `${e.counts.attended} came` : `${e.counts.yes} going` }}</div>
        <div v-for="m in e.mine" :key="m.memberId" class="small">
          {{ m.firstName }}: {{ past ? (m.attended ? 'came' : 'did not come') : m.answer ? ANSWER[m.answer] : 'no answer yet' }}
        </div>
      </li>
    </ul>
  </section>
  <UiEmpty v-if="events.length && !months.length" :title="past ? 'Nothing in the past yet' : 'Nothing coming up'" />
  </template>
</template>
