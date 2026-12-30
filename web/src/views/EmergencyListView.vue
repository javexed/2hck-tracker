<script setup lang="ts">
// Who is on an outing, how to reach their families, and what a first-aider must know. To print and take along.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { EmergencyList } from 'shared'
import { api, problemText } from '../api'
import { when } from '../lib/dates'
import { forgetFile, lastFile, saveFile } from '../lib/download'

const props = defineProps<{ id: number }>()
const list = ref<EmergencyList | null>(null)
const problem = ref('')
onMounted(async () => {
  try {
    list.value = await api.emergencyList(props.id)
  } catch (e) {
    problem.value = problemText(e)
  }
})
// "None" written in the allergies box is not an allergy to flag.
const real = (list: string[]) => list.some((x) => !/^\s*(none|no|nil|n\/?a|nka|nkda|-+)\.?\s*$/i.test(x.replace(/^[^:]*:\s*/, '')))
const print = () => window.print()
onBeforeUnmount(forgetFile)
const busy = ref(false)
async function pdf(contacts = true) {
  busy.value = true
  problem.value = ''
  try {
    saveFile(await api.emergencyPlan(props.id, contacts), `emergency-response-plan-${props.id}${contacts ? '-leaders-copy' : '-for-approval'}.pdf`, `/api/events/${props.id}/emergency-plan.pdf?inline=true${contacts ? '' : '&contacts=false'}`)
  } catch (e) {
    problem.value = problemText(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <p class="no-print"><RouterLink :to="`/events/${id}`">← Event</RouterLink> · <RouterLink :to="`/events/${id}/plan`">Edit the plan</RouterLink></p>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <template v-if="list">
    <div class="heading">
      <h1>Emergency response plan: contacts and health</h1>
      <button type="button" class="no-print" :disabled="busy" @click="pdf()">{{ busy ? 'Preparing…' : 'Leaders\' copy with contacts (PDF)' }}</button>
      <button type="button" class="no-print soft" :disabled="busy" @click="pdf(false)">Copy for approval (PDF)</button>
      <button type="button" class="no-print soft" @click="print">Print this page</button>
    </div>
    <p v-if="lastFile" class="notice no-print" role="status">Saved to your downloads as <strong>{{ lastFile.name }}</strong>. Cannot find it? <a :href="lastFile.url" target="_blank" rel="noopener">Open it here</a>.</p>
    <dl class="facts">
      <dt>Outing</dt><dd>{{ list.event.title }}</dd>
      <dt>When</dt><dd>{{ when(list.event.startsAt, list.event.endsAt, list.event.allDay) }}</dd>
      <dt>Where</dt><dd>{{ list.event.location || '—' }}</dd>
      <template v-if="list.scouterInCharge"><dt>Scouter in charge</dt><dd>{{ list.scouterInCharge }}</dd></template>
      <template v-if="list.emergencyContact"><dt>Contact at home</dt><dd>{{ list.emergencyContact }}</dd></template>
      <template v-if="list.firstAiders"><dt>First aiders</dt><dd>{{ list.firstAiders }}</dd></template>
      <template v-if="list.hospital"><dt>Nearest hospital</dt><dd>{{ list.hospital }}</dd></template>
      <template v-if="list.meetingPoint"><dt>Meeting point</dt><dd>{{ list.meetingPoint }}</dd></template>
    </dl>
    <p v-if="!list.people.length" class="quiet">Nobody has said yes yet.</p>
    <table v-else class="emergency">
      <thead><tr><th>Name</th><th>Reach the family</th><th>Allergies</th><th>Diet</th><th>Health</th></tr></thead>
      <tbody>
        <tr v-for="p in list.people" :key="p.memberId">
          <td><strong>{{ p.name }}</strong><div class="quiet small">{{ [p.kind === 'youth' ? p.patrol : 'Scouter', p.birthdate ? `born ${p.birthdate}` : ''].filter(Boolean).join(' · ') }}</div></td>
          <td><div v-for="x in p.phones" :key="x">{{ x }}</div><div v-for="x in p.address" :key="x" class="small">{{ x }}</div><div v-for="x in p.familyEmails" :key="x" class="quiet small">{{ x }}</div></td>
          <td :class="{ flag: real(p.allergies) }"><div v-for="x in p.allergies" :key="x">{{ x }}</div></td>
          <td><div v-for="x in p.diet" :key="x">{{ x }}</div></td>
          <td><div v-for="x in p.health" :key="x">{{ x }}</div></td>
        </tr>
      </tbody>
    </table>
    <p class="quiet small">Private. Shred or delete after the outing.</p>
  </template>
</template>
