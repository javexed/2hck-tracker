<script setup lang="ts">
// An outing's sign-up sheet to print: everyone's answer, with a box to tick at the door.
import { computed, onMounted, ref } from 'vue'
import type { EventDetail } from 'shared'
import { api, problemText } from '../api'
import { when } from '../lib/dates'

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
  return [...answered, ...rest].sort((a, b) => order(a.answer) - order(b.answer) || (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'youth' ? -1 : 1))
})
const going = computed(() => rows.value.filter((r) => r.answer === 'yes'))
const print = () => window.print()
</script>

<template>
  <p class="no-print"><RouterLink :to="`/events/${id}`">← Event</RouterLink></p>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <template v-if="event">
    <div class="heading">
      <h1>{{ event.title }}</h1>
      <button type="button" class="no-print" @click="print">Print</button>
    </div>
    <p>{{ when(event.startsAt, event.endsAt, event.allDay) }}<template v-if="event.location"> · {{ event.location }}</template></p>
    <p v-if="event.leadersOnly"><strong>{{ going.length }}</strong> going<template v-if="going.some((r) => r.guests)">, {{ going.reduce((n, r) => n + r.guests, 0) }} guests</template></p>
    <p v-else><strong>{{ going.filter((r) => r.kind === 'youth').length }}</strong> youth and <strong>{{ going.filter((r) => r.kind !== 'youth').length }}</strong> adults going<template v-if="going.some((r) => r.guests)">, {{ going.reduce((n, r) => n + r.guests, 0) }} guests</template></p>
    <label v-if="roll.length" class="check no-print"><input v-model="everyone" type="checkbox" /> Include those who have not answered</label>
    <table class="sheet">
      <thead><tr><th class="box">Here</th><th>Name</th><th>Answer</th><th>Notes</th></tr></thead>
      <tbody>
        <tr v-for="r in rows" :key="r.memberId" :class="{ quiet: r.answer === 'no' }">
          <td class="box">☐</td>
          <td>{{ r.name }}<span v-if="r.kind !== 'youth'" class="quiet small"> · {{ r.kind }}</span></td>
          <td>{{ r.answer ? ANSWER[r.answer] : '' }}<template v-if="r.guests"> +{{ r.guests }}</template></td>
          <td class="notes"></td>
        </tr>
      </tbody>
    </table>
  </template>
</template>
