<script setup lang="ts">
// An outing's list of who's going, to print: everyone's answer, with a box to tick at the door.
import { computed, onMounted, ref } from 'vue'
import type { EventDetail } from 'shared'
import { api, problemText } from '../api'
import { when } from '../lib/dates'
import { UiButton, UiNotice, UiPageHeading } from '../ui'

const props = defineProps<{ id: number }>()
const event = ref<EventDetail | null>(null)
const roll = ref<Awaited<ReturnType<typeof api.roll>>>([])
const problem = ref('')
const everyone = ref(false)
onMounted(async () => {
  try {
    event.value = await api.event(props.id)
    roll.value = await api.roll(props.id).catch(() => [])
  } catch (e) {
    problem.value = problemText(e)
  }
})
const ANSWER: Record<string, string> = { yes: 'Going', maybe: 'Maybe', no: 'Not going' }
const rows = computed(() => {
  const answered = (event.value?.people ?? []).map((p) => ({ memberId: p.memberId, name: `${p.firstName} ${p.lastName}`.trim(), kind: p.kind as string, answer: p.answer as string | null, guests: p.guests }))
  const rest = everyone.value ? roll.value.filter((r) => !answered.some((a) => a.memberId === r.memberId)).map((r) => ({ memberId: r.memberId, name: `${r.firstName} ${r.lastName}`.trim(), kind: r.kind, answer: null, guests: 0 })) : []
  const order = (a: string | null) => (a === 'yes' ? 0 : a === 'maybe' ? 1 : a === null ? 2 : 3)
  return [...answered, ...rest].sort((a, b) => order(a.answer) - order(b.answer) || a.name.localeCompare(b.name))
})
const going = computed(() => rows.value.filter((r) => r.answer === 'yes'))
// Within each answer: youth first, then leaders, then any other adults.
const parts = (list: typeof rows.value) =>
  [
    { title: 'Youth', rows: list.filter((r) => r.kind === 'youth') },
    { title: 'Leaders', rows: list.filter((r) => r.kind === 'leader') },
    { title: 'Other adults', rows: list.filter((r) => r.kind !== 'youth' && r.kind !== 'leader') },
  ].filter((p) => p.rows.length)
const groups = computed(() =>
  [
    { title: 'Going', rows: going.value },
    { title: 'Maybe', rows: rows.value.filter((r) => r.answer === 'maybe') },
    { title: 'No answer yet', rows: rows.value.filter((r) => r.answer === null) },
    { title: 'Not going', rows: rows.value.filter((r) => r.answer === 'no') },
  ].filter((g) => g.rows.length).map((g) => ({ ...g, parts: parts(g.rows) })),
)
const print = () => window.print()
</script>

<template>
  <p class="no-print"><RouterLink :to="`/events/${id}`">← Event</RouterLink></p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <div v-if="event" class="sheet-page">
    <UiPageHeading :title="event.title">
      <UiButton class="no-print" @click="print">Print</UiButton>
    </UiPageHeading>
    <dl class="sheet-facts">
      <div><dt>When</dt><dd>{{ when(event.startsAt, event.endsAt, event.allDay) }}</dd></div>
      <div v-if="event.location"><dt>Where</dt><dd>{{ event.location }}</dd></div>
      <div>
        <dt>Going</dt>
        <dd v-if="event.leadersOnly || event.adultsOnly">{{ going.length }}<template v-if="going.some((r) => r.guests)">, {{ going.reduce((n, r) => n + r.guests, 0) }} guests</template></dd>
        <dd v-else>{{ going.filter((r) => r.kind === 'youth').length }} youth, {{ going.filter((r) => r.kind !== 'youth').length }} adults<template v-if="going.some((r) => r.guests)">, {{ going.reduce((n, r) => n + r.guests, 0) }} guests</template></dd>
      </div>
    </dl>
    <label v-if="roll.length" class="check no-print"><input v-model="everyone" type="checkbox" /> Include those who have not answered</label>
    <section v-for="g in groups" :key="g.title" class="sheet-group">
      <h2>{{ g.title }} · {{ g.rows.length }}</h2>
      <table class="sheet">
        <thead><tr><th class="box">Here</th><th>Name</th><th class="answer">Answer</th><th class="notes">Notes</th></tr></thead>
        <tbody v-for="p in g.parts" :key="p.title">
          <tr v-if="!(event.leadersOnly || event.adultsOnly) || g.parts.length > 1" class="part"><th colspan="4" scope="rowgroup">{{ p.title }} · {{ p.rows.length }}</th></tr>
          <tr v-for="r in p.rows" :key="r.memberId">
            <td class="box"><span class="tick" aria-hidden="true"></span></td>
            <td>{{ r.name }}<span v-if="r.kind !== 'youth' && r.kind !== 'leader'" class="quiet small"> · {{ r.kind }}</span></td>
            <td>{{ r.answer ? ANSWER[r.answer] : '' }}<template v-if="r.guests"> +{{ r.guests }}</template></td>
            <td class="notes"></td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>
