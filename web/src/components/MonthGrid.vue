<script setup lang="ts">
// A month as a grid of days, Sunday first, with each event on every day it covers.
import { computed, nextTick, ref, watch } from 'vue'
import type { Birthday, EventSummary, Section } from 'shared'
import { dayKey, nextDay, startTime, when } from '../lib/dates'
import { UiButton, UiTag } from '../ui'

// With sections given, each event is in its section's colour (the section in view when it is on that calendar too).
const props = defineProps<{ events: EventSummary[]; birthdays?: Birthday[]; sections?: Section[]; section?: number }>()
const keyOf = (e: EventSummary) => props.sections?.find((s) => s.id === (e.sections.find((x) => x === props.section) ?? e.sections[0]))?.key
/** Birthdays on a day (YYYY-MM-DD), with the age turned that year. */
const born = (key: string) => (props.birthdays ?? []).filter((b) => b.month === Number(key.slice(5, 7)) && b.day === Number(key.slice(8, 10))).map((b) => ({ ...b, age: Number(key.slice(0, 4)) - b.year }))
/** A youth's age is said; an adult's is not. */
const said = (b: { name: string; age: number }) => (b.age > 0 && b.age < 19 ? `${b.name} turns ${b.age}` : `${b.name}'s birthday`)
const todayKey = dayKey(new Date())
const shown = ref(todayKey.slice(0, 7)) // YYYY-MM
const picked = ref<string | null>(null)
watch(shown, () => (picked.value = null))
// On a phone the day's events are listed under the grid: bring that list into view when a day is tapped.
const dayList = ref<HTMLElement | null>(null)
async function pick(key: string) {
  picked.value = byDay.value.has(key) || born(key).length ? key : null
  if (!picked.value) return
  await nextTick()
  dayList.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  dayList.value?.focus({ preventScroll: true })
}

function move(by: number) {
  const [y, m] = shown.value.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + by, 1))
  shown.value = d.toISOString().slice(0, 7)
}
const title = computed(() => new Date(`${shown.value}-15T12:00:00Z`).toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' }))

/** Every day an event covers (the last day counts; an end at midnight does not start a new day). */
const byDay = computed(() => {
  const map = new Map<string, EventSummary[]>()
  for (const e of props.events) {
    const first = dayKey(e.startsAt)
    let last = e.endsAt ? dayKey(new Date(new Date(e.endsAt).getTime() - (e.allDay ? 0 : 1))) : first
    if (last < first) last = first
    for (let d = first, n = 0; d <= last && n < 31; d = nextDay(d), n++) map.set(d, [...(map.get(d) ?? []), e])
  }
  return map
})

const weeks = computed(() => {
  const first = new Date(`${shown.value}-01T12:00:00Z`)
  const start = new Date(first)
  start.setUTCDate(1 - first.getUTCDay())
  const out: { key: string; day: number; inMonth: boolean }[][] = []
  const d = new Date(start)
  do {
    const week = []
    for (let i = 0; i < 7; i++) {
      const key = d.toISOString().slice(0, 10)
      week.push({ key, day: d.getUTCDate(), inMonth: key.startsWith(shown.value) })
      d.setUTCDate(d.getUTCDate() + 1)
    }
    out.push(week)
  } while (d.toISOString().slice(0, 7) === shown.value)
  return out
})

const going = (e: EventSummary) => e.mine.some((m) => m.answer === 'yes')
const label = (e: EventSummary, key: string) => (e.allDay || dayKey(e.startsAt) !== key ? e.title : `${startTime(e.startsAt)} ${e.title}`)
const pickedEvents = computed(() => (picked.value ? byDay.value.get(picked.value) ?? [] : []))
const pickedTitle = computed(() => picked.value && new Date(`${picked.value}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }))
</script>

<template>
  <div class="month-nav">
    <button type="button" class="icon-button" aria-label="Previous month" @click="move(-1)">‹</button>
    <h2>{{ title }}</h2>
    <button type="button" class="icon-button" aria-label="Next month" @click="move(1)">›</button>
    <UiButton v-if="shown !== todayKey.slice(0, 7)" variant="link" @click="shown = todayKey.slice(0, 7)">Today</UiButton>
  </div>
  <div class="month" role="grid" :aria-label="title">
    <div class="weekdays" role="row"><span v-for="w in ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']" :key="w" role="columnheader">{{ w }}</span></div>
    <div v-for="(week, i) in weeks" :key="i" class="week" role="row">
      <div
        v-for="c in week" :key="c.key" role="gridcell" class="cell"
        :class="{ out: !c.inMonth, today: c.key === todayKey, picked: c.key === picked, busy: byDay.has(c.key) || born(c.key).length > 0 }"
        @click="pick(c.key)"
      >
        <span class="date">{{ c.day }}</span>
        <RouterLink
          v-for="e in byDay.get(c.key) ?? []" :key="e.id" :to="`/events/${e.id}`" class="chip" :data-section="keyOf(e)"
          :class="[e.status, { going: going(e), leaders: e.leadersOnly }]" :title="`${e.title}${e.leadersOnly ? ' · leaders only' : e.adultsOnly ? ' · adults' : ''} · ${when(e.startsAt, e.endsAt, e.allDay)}`" @click.stop
        >{{ label(e, c.key) }}</RouterLink>
        <RouterLink v-for="b in born(c.key)" :key="`b${b.memberId}`" :to="`/members/${b.memberId}`" class="chip birthday" :title="said(b)" @click.stop>{{ said({ ...b, name: b.name.split(' ')[0]! }) }}</RouterLink>
        <span class="dots" aria-hidden="true"><i v-for="b in born(c.key)" :key="`b${b.memberId}`" class="birthday" /><i v-for="e in byDay.get(c.key) ?? []" :key="e.id" :class="e.status" :data-section="keyOf(e)" /></span>
      </div>
    </div>
  </div>
  <section v-if="picked" ref="dayList" tabindex="-1" class="day-list" :aria-label="pickedTitle ?? ''">
    <h3>{{ pickedTitle }}</h3>
    <ul class="events">
      <li v-for="b in born(picked)" :key="`b${b.memberId}`"><RouterLink :to="`/members/${b.memberId}`" class="event-title">{{ said(b) }}</RouterLink> <UiTag>Birthday</UiTag></li>
      <li v-for="e in pickedEvents" :key="e.id" :class="{ cancelled: e.status === 'cancelled' }">
        <RouterLink :to="`/events/${e.id}`" class="event-title">{{ e.title }}</RouterLink>
        <UiTag v-if="e.status !== 'scheduled'">{{ e.status === 'cancelled' ? 'Cancelled' : 'Tentative' }}</UiTag>
        <UiTag v-if="e.leadersOnly">Leaders only</UiTag><UiTag v-else-if="e.adultsOnly">Adults</UiTag>
        <div class="quiet">{{ when(e.startsAt, e.endsAt, e.allDay) }}<template v-if="e.location"> · {{ e.location }}</template></div>
      </li>
    </ul>
  </section>
</template>
