<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { PROPOSAL_STATUS, type Proposal } from 'shared'
import { api } from '../api'
import { day } from '../lib/dates'
import { useSession } from '../stores/session'
import { UiButton, UiNotice, UiPageHeading } from '../ui'

const session = useSession()
const all = ref<Proposal[] | null>(null)
const problem = ref('')
const youth = computed(() => session.me?.role === 'youth')
const groups = computed(() => {
  const list = all.value ?? []
  return [
    { title: 'Waiting for an answer', items: list.filter((p) => p.status === 'waiting' || p.status === 'returned') },
    { title: 'Approved', items: list.filter((p) => p.status === 'approved') },
    { title: 'Declined', items: list.filter((p) => p.status === 'declined') },
  ].filter((g) => g.items.length)
})

onMounted(async () => {
  try { all.value = await api.proposals() } catch (e) { problem.value = e instanceof Error ? e.message : 'Could not load the suggestions.' }
})
</script>

<template>
  <UiPageHeading :title="youth ? 'Events you suggested' : `Events suggested by ${session.words.youth}s`">
    <UiButton v-if="session.suggests" to="/suggest">Suggest an event</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <p v-else-if="!all" class="quiet">Loading…</p>
  <p v-else-if="!all.length" class="all-done">{{ youth ? 'You have not suggested an event yet.' : `No ${session.words.youth} has suggested an event yet.` }}</p>
  <section v-for="g in groups" :key="g.title" class="task" :aria-label="g.title">
    <h2>{{ g.title }} <span class="count">{{ g.items.length }}</span></h2>
    <article v-for="p in g.items" :key="p.id" class="task-card" :class="{ settled: p.status === 'approved' || p.status === 'declined' }">
      <RouterLink :to="`/suggestions/${p.id}`" class="event-title">{{ p.title }}</RouterLink>
      <span v-if="p.status === 'waiting' || p.status === 'returned'" class="tag" :class="{ late: p.status === 'returned' }">{{ PROPOSAL_STATUS[p.status] }}</span>
      <div class="quiet">{{ day(p.startsAt) }}<template v-if="!youth"> · from {{ p.by }}</template><template v-if="p.decidedBy"> · answered by {{ p.decidedBy }}</template></div>
      <div v-if="p.note" class="small">{{ youth ? 'A Scouter wrote' : 'Note' }}: {{ p.note }}</div>
      <RouterLink v-if="p.eventId" :to="`/events/${p.eventId}`" class="small">Open the event</RouterLink>
    </article>
  </section>
</template>
