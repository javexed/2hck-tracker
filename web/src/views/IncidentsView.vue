<script setup lang="ts">
// Incidents: a leader records what happened; the Group Commissioner or the committee reads it and marks it reviewed.
import { onMounted, reactive, ref } from 'vue'
import { INCIDENT_KINDS, INCIDENT_LABELS, type EventSummary, type IncidentInput, type Incidents } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'

const data = ref<Incidents | null>(null)
const events = ref<EventSummary[]>([])
const problem = ref('')
const busy = ref(false)
const adding = ref(false)
const notes = reactive<Record<number, string>>({})
const blank = (): IncidentInput => ({ happenedOn: today(), eventId: null, kind: 'injury', title: '', what: '', action: '' })
const f = reactive<IncidentInput>(blank())

async function run(action: () => Promise<Incidents>) {
  busy.value = true
  problem.value = ''
  try {
    data.value = await action()
    return true
  } catch (e) {
    problem.value = problemText(e)
    return false
  } finally {
    busy.value = false
  }
}
onMounted(async () => {
  await run(api.incidents)
  if (data.value?.may.record) {
    const now = Date.now()
    // Events of the last two months: what an incident most likely happened at.
    events.value = (await api.events().catch(() => [])).filter((e) => { const t = new Date(e.startsAt).getTime(); return t < now + 86400_000 && t > now - 60 * 86400_000 }).reverse()
  }
})
async function save() {
  if (await run(() => api.addIncident({ ...f, eventId: f.eventId || null }))) {
    Object.assign(f, blank())
    adding.value = false
  }
}
</script>

<template>
  <div class="heading">
    <h1>Incidents</h1>
    <button v-if="data?.may.record && !adding" type="button" @click="adding = true">Record an incident</button>
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <form v-if="adding" class="card" @submit.prevent="save">
    <div class="row">
      <label>Date<input v-model="f.happenedOn" type="date" required /></label>
      <label>Kind
        <select v-model="f.kind"><option v-for="k in INCIDENT_KINDS" :key="k" :value="k">{{ INCIDENT_LABELS[k] }}</option></select>
      </label>
      <label class="grow">At
        <select v-model.number="f.eventId"><option :value="null">Not at an event</option><option v-for="e in events" :key="e.id" :value="e.id">{{ day(e.startsAt) }} · {{ e.title }}</option></select>
      </label>
    </div>
    <label>In a few words<input v-model="f.title" required maxlength="150" /></label>
    <label>What happened<textarea v-model="f.what" rows="5" required maxlength="10000"></textarea></label>
    <label>What was done<textarea v-model="f.action" rows="3" maxlength="10000"></textarea></label>
    <div class="row">
      <button type="submit" :disabled="busy">Save</button>
      <button type="button" class="soft" @click="adding = false">Cancel</button>
    </div>
  </form>
  <template v-if="data">
    <p v-if="!data.incidents.length" class="quiet">None recorded.</p>
    <article v-for="i in data.incidents" :key="i.id" class="card incident">
      <h2>{{ i.title }} <span class="tag" :class="{ late: !i.reviewedAt }">{{ i.reviewedAt ? 'Reviewed' : 'To review' }}</span></h2>
      <div class="quiet">{{ day(i.happenedOn) }} · {{ INCIDENT_LABELS[i.kind] }}<template v-if="i.eventTitle"> · {{ i.eventTitle }}</template> · recorded by {{ i.reportedBy }}</div>
      <p class="pre">{{ i.what }}</p>
      <p v-if="i.action" class="pre"><strong>What was done:</strong> {{ i.action }}</p>
      <p v-if="i.reviewedAt" class="quiet">Reviewed by {{ i.reviewedBy }}, {{ day(i.reviewedAt) }}<template v-if="i.reviewNote">: {{ i.reviewNote }}</template></p>
      <form v-else-if="data.may.review" class="row" @submit.prevent="run(() => api.reviewIncident(i.id, notes[i.id] ?? ''))">
        <label class="grow">Note<input v-model="notes[i.id]" maxlength="5000" /></label>
        <button type="submit" :disabled="busy">Mark reviewed</button>
      </form>
    </article>
  </template>
</template>
