<script setup lang="ts">
// IT: what printed documents are headed with, and the logo at the top of the site.
import { onMounted, reactive, ref } from 'vue'
import type { EventRisk } from 'shared'
import { api, problemText } from '../api'
import { toast } from '../lib/toast'

const f = reactive({ name: '', numbers: '', contacts: '', procedures: '', communications: '', kits: '' })
const ownLogo = ref(false)
const stamp = ref(Date.now())
const problem = ref('')
const busy = ref(false)
onMounted(async () => {
  try {
    const d = await api.documents()
    Object.assign(f, { name: d.name, numbers: d.numbers, contacts: d.contacts, procedures: d.procedures, communications: d.communications, kits: d.kits })
    ownLogo.value = d.ownLogo
    const r = await api.risks()
    risks.value = r.risks.map((x) => ({ ...x }))
    ownRisks.value = r.own
  } catch (e) {
    problem.value = problemText(e)
  }
})
async function run(what: () => Promise<unknown>, said: string) {
  busy.value = true
  problem.value = ''
  try {
    await what()
    ownLogo.value = (await api.documents()).ownLogo
    stamp.value = Date.now()
    toast(said)
  } catch (e) {
    problem.value = problemText(e)
  } finally {
    busy.value = false
  }
}
const save = () => run(() => api.saveDocuments({ ...f }), 'Saved.')
function pick(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void run(() => api.setLogo(file), 'Logo changed. Reload to see it at the top.')
}
const remove = () => run(() => api.removeLogo(), 'Logo removed.')

// The risks leaders pick from when they plan an outing.
const risks = ref<EventRisk[]>([])
const ownRisks = ref(false)
async function saveRisks(list: EventRisk[], said: string) {
  await run(async () => {
    const r = await api.saveRisks(list)
    risks.value = r.risks.map((x) => ({ ...x }))
    ownRisks.value = r.own
  }, said)
}
const builtIn = () => confirm('Replace this list with the one the site comes with?') && saveRisks([], 'The built-in list is back.')
</script>

<template>
  <section class="it-card" aria-label="Logo and documents">
    <h2>Logo and documents</h2>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="row logo-row">
      <img class="logo-wide" :src="`/api/logo?v=${stamp}`" alt="Logo" height="48" />
      <label>{{ ownLogo ? 'Change the logo' : 'Upload a logo' }}<input type="file" accept="image/png,image/jpeg" :disabled="busy" @change="pick" /></label>
      <button v-if="ownLogo" type="button" class="link" :disabled="busy" @click="remove">Use the built-in one</button>
    </div>
    <p class="quiet small">PNG or JPEG, wider than tall, up to 1 MB.</p>
    <form @submit.prevent="save">
      <label>Name on documents<input v-model="f.name" maxlength="100" /></label>
      <label>Emergency numbers<textarea v-model="f.numbers" rows="3" maxlength="500"></textarea></label>
      <h3>Emergency response plans</h3>
      <label>Contacts: Group Commissioner, support Scouter, council<textarea v-model="f.contacts" rows="4" maxlength="2000"></textarea></label>
      <label>First aid kits: where they are<textarea v-model="f.kits" rows="2" maxlength="1000"></textarea></label>
      <label>Emergency procedures<textarea v-model="f.procedures" rows="10" maxlength="6000"></textarea></label>
      <label>Communications<textarea v-model="f.communications" rows="5" maxlength="3000"></textarea></label>
      <button type="submit" :disabled="busy">Save</button>
    </form>
    <form @submit.prevent="saveRisks(risks, 'Risk list saved.')">
      <h3>Risks to pick from</h3>
      <p class="quiet small">Leaders pick from these when they plan an outing, and change the words to suit it. Plans already written keep their words.</p>
      <details v-for="(r, i) in risks" :key="i" class="risk">
        <summary>{{ r.risk || 'New risk' }}</summary>
        <label>Risk<input v-model="r.risk" maxlength="300" required /></label>
        <label>How it is handled<textarea v-model="r.plan" rows="3" maxlength="1500"></textarea></label>
        <div class="row">
          <label>Lead<input v-model="r.lead" maxlength="100" /></label>
          <button type="button" class="link" @click="risks.splice(i, 1)">Remove</button>
        </div>
      </details>
      <div class="row">
        <button v-if="risks.length < 40" type="button" class="soft" @click="risks.push({ risk: '', plan: '', lead: '' })">Add a risk</button>
        <button type="submit" :disabled="busy || !risks.length">Save the list</button>
        <button v-if="ownRisks" type="button" class="link" :disabled="busy" @click="builtIn">Use the built-in list</button>
      </div>
    </form>
  </section>
</template>
