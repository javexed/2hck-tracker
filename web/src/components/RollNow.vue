<script setup lang="ts">
// The roll of an event that is on now, at the very top of a Scouter's home page. Several Scouters can
// mark together; the same roll has a page of its own for the door (DoorView).
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { RollNow } from 'shared'
import { api, problemText } from '../api'
import { flush, waitingFor } from '../lib/doorQueue'
import RollBoard from './RollBoard.vue'
import { UiButton, UiNotice, ask, toast } from '../ui'

const roll = ref<RollNow | null>(null)
const problem = ref('')
let timer: ReturnType<typeof setInterval> | undefined
// Taps not yet with the server win over what a refresh brings back.
async function refresh() {
  if (roll.value?.events.some((e) => waitingFor(e.eventId))) return
  try { const next = await api.rollNow(); if (!next.events.some((e) => waitingFor(e.eventId))) roll.value = next } catch { /* the next tick tries again */ }
}
onMounted(() => { void refresh(); timer = setInterval(refresh, 15000) })
onBeforeUnmount(() => clearInterval(timer))

type Ev = RollNow['events'][number]
const everyone = (e: Ev) => e.groups.flatMap((g) => g.people)
const hereCount = (e: Ev) => everyone(e).filter((p) => p.here).length
const stillHere = (e: Ev) => everyone(e).filter((p) => p.here && !p.leftAt).length
const leaving = reactive<Record<number, boolean>>({})
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })
async function done(e: Ev) {
  if (!(await ask({ title: 'Finished taking attendance?', body: `${hereCount(e)} marked here. This takes the list off the home page. Signing out, and any change, is still there on the event's page.`, yes: 'Finished' }))) return
  try { await flush(); await api.rollDone(e.eventId); roll.value = { events: roll.value!.events.filter((x) => x.eventId !== e.eventId) }; toast('Attendance saved.') }
  catch (err) { problem.value = problemText(err) }
}
</script>

<template>
  <section v-for="e in roll?.events ?? []" :key="e.eventId" class="roll-now" :aria-label="`Attendance for ${e.title}`">
    <div class="head">
      <div><h2>Who is here?</h2><div class="quiet"><RouterLink :to="`/events/${e.eventId}`">{{ e.title }}</RouterLink> · {{ time(e.startsAt) }}<template v-if="e.endsAt"> to {{ time(e.endsAt) }}</template></div></div>
      <div class="tally" aria-live="polite"><strong>{{ leaving[e.eventId] ? stillHere(e) : hereCount(e) }}</strong> {{ leaving[e.eventId] ? 'still here' : 'here' }}</div>
    </div>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <RollBoard v-model:leaving="leaving[e.eventId]" :event="e" />
    <div class="foot">
      <span class="quiet">{{ leaving[e.eventId] ? 'Tap a name when they go home.' : 'Tap a name when they arrive.' }} Each tap is saved, with the time.</span>
      <span class="row"><UiButton variant="link" :to="`/events/${e.eventId}/door`">Open full page</UiButton><UiButton variant="soft" @click="done(e)">Finished</UiButton></span>
    </div>
  </section>
</template>

<style scoped>
.roll-now { border: 2px solid var(--accent); border-radius: var(--radius); background: var(--card); padding: var(--space-4); margin-bottom: var(--space-5); }
.head { display: flex; align-items: start; justify-content: space-between; gap: var(--space-3); }
.head h2 { margin: 0; }
.tally { text-align: right; white-space: nowrap; }
.tally strong { font-size: 1.6rem; color: var(--ok); }
.foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); margin-top: var(--space-4); }
</style>
