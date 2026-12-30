<script setup lang="ts">
// Incidents: a leader records what happened; the Group Commissioner or the committee reads it and marks it reviewed.
import { onMounted, reactive, ref } from 'vue'
import { INCIDENT_KINDS, INCIDENT_LABELS, type EventSummary, type IncidentInput, type Incidents } from 'shared'
import { api, problemText } from '../api'
import { saveBlob } from '../lib/download'
import { day, today } from '../lib/dates'
import { UiButton, UiField, UiInput, UiNotice, UiPageHeading, UiTag, UiTextarea } from '../ui'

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
async function report(id: number) {
  try { saveBlob(await api.file(`incidents/${id}/report.pdf`), `incident-report-${id}.pdf`) } catch (e) { problem.value = problemText(e) }
}
</script>

<template>
  <UiPageHeading title="Incidents">
    <UiButton v-if="data?.may.record && !adding" @click="adding = true">Record an incident</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <form v-if="adding" class="card" @submit.prevent="save">
    <div class="row">
      <UiInput v-model="f.happenedOn" type="date" required label="Date" />
      <UiField v-slot="fl" label="Kind"><select :id="fl.id" class="ui-input" v-model="f.kind"><option v-for="k in INCIDENT_KINDS" :key="k" :value="k">{{ INCIDENT_LABELS[k] }}</option></select></UiField>
      <UiField v-slot="fl" label="At"><select :id="fl.id" class="ui-input" v-model.number="f.eventId"><option :value="null">Not at an event</option><option v-for="e in events" :key="e.id" :value="e.id">{{ day(e.startsAt) }} · {{ e.title }}</option></select></UiField>
    </div>
    <UiInput v-model="f.title" required maxlength="150" label="In a few words" />
    <UiTextarea v-model="f.what" :rows="5" required maxlength="10000" label="What happened" />
    <UiTextarea v-model="f.action" :rows="3" maxlength="10000" label="What was done" :required="false" />
    <div class="row">
      <UiButton type="submit" :disabled="busy">Save</UiButton>
      <UiButton variant="soft" @click="adding = false">Cancel</UiButton>
    </div>
  </form>
  <template v-if="data">
    <p v-if="!data.incidents.length" class="quiet">None recorded.</p>
    <article v-for="i in data.incidents" :key="i.id" class="card incident">
      <h2>{{ i.title }} <UiTag :tone="!i.reviewedAt ? 'problem' : 'neutral'">{{ i.reviewedAt ? 'Reviewed' : 'To review' }}</UiTag></h2>
      <div class="quiet">{{ day(i.happenedOn) }} · {{ INCIDENT_LABELS[i.kind] }}<template v-if="i.eventTitle"> · {{ i.eventTitle }}</template> · recorded by {{ i.reportedBy }}</div>
      <p class="pre">{{ i.what }}</p>
      <p v-if="i.action" class="pre"><strong>What was done:</strong> {{ i.action }}</p>
      <div v-if="data.may.report" class="row no-print"><UiButton variant="soft" :disabled="busy" @click="report(i.id)">Report (PDF)</UiButton></div>
      <p v-if="i.reviewedAt" class="quiet">Reviewed by {{ i.reviewedBy }}, {{ day(i.reviewedAt) }}<template v-if="i.reviewNote">: {{ i.reviewNote }}</template></p>
      <form v-else-if="data.may.review" class="row" @submit.prevent="run(() => api.reviewIncident(i.id, notes[i.id] ?? ''))">
        <UiInput v-model="notes[i.id]" maxlength="5000" label="Note" :required="false" />
        <UiButton type="submit" :disabled="busy">Mark reviewed</UiButton>
      </form>
    </article>
  </template>
</template>
