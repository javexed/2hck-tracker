<script setup lang="ts">
// IT: what printed documents are headed with, and the logo at the top of the site.
import { onMounted, reactive, ref } from 'vue'
import type { EventRisk } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiInput, UiNotice, UiTextarea, ask, toast } from '../ui'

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
const builtIn = async () => { if (await ask({ title: 'Use the built-in list?', body: 'This replaces your list of risks with the one the site comes with.', yes: 'Replace it', danger: true })) await saveRisks([], 'The built-in list is back.') }
</script>

<template>
  <section class="panel" aria-label="Logo and documents">
    <h2>Logo and documents</h2>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div class="logo-row">
      <img class="logo-wide" :src="`/api/logo?v=${stamp}`" alt="Logo" height="48" />
      <label class="ui-button soft file">{{ ownLogo ? 'Change the logo' : 'Upload a logo' }}<input type="file" accept="image/png,image/jpeg" :disabled="busy" @change="pick" /></label>
      <UiButton v-if="ownLogo" variant="link" :disabled="busy" @click="remove">Use the built-in one</UiButton>
    </div>
    <p class="quiet small">PNG or JPEG, wider than tall, up to 1 MB.</p>
    <form @submit.prevent="save">
      <UiInput v-model="f.name" label="Name on documents" :required="false" maxlength="100" />
      <UiTextarea v-model="f.numbers" label="Emergency numbers" :rows="3" :required="false" maxlength="500" />
      <h3>Emergency response plans</h3>
      <UiTextarea v-model="f.contacts" label="Contacts: Group Commissioner, support Scouter, council" :rows="4" :required="false" maxlength="2000" />
      <UiTextarea v-model="f.kits" label="First aid kits: where they are" :rows="2" :required="false" maxlength="1000" />
      <UiTextarea v-model="f.procedures" label="Emergency procedures" :rows="10" :required="false" maxlength="6000" />
      <UiTextarea v-model="f.communications" label="Communications" :rows="5" :required="false" maxlength="3000" />
      <UiButton type="submit" :disabled="busy">Save</UiButton>
    </form>
    <form @submit.prevent="saveRisks(risks, 'Risk list saved.')">
      <h3>Risks to pick from</h3>
      <p class="quiet small">Leaders pick from these when they plan an outing, and change the words to suit it. Plans already written keep their words.</p>
      <details v-for="(r, i) in risks" :key="i" class="risk">
        <summary>{{ r.risk || 'New risk' }}</summary>
        <UiInput v-model="r.risk" label="Risk" maxlength="300" />
        <UiTextarea v-model="r.plan" label="How it is handled" :rows="3" :required="false" maxlength="1500" />
        <div class="with-button">
          <UiInput v-model="r.lead" label="Lead" :required="false" maxlength="100" />
          <UiButton variant="link" @click="risks.splice(i, 1)">Remove</UiButton>
        </div>
      </details>
      <div class="buttons">
        <UiButton v-if="risks.length < 40" variant="soft" @click="risks.push({ risk: '', plan: '', lead: '' })">Add a risk</UiButton>
        <UiButton type="submit" :disabled="busy || !risks.length">Save the list</UiButton>
        <UiButton v-if="ownRisks" variant="link" :disabled="busy" @click="builtIn">Use the built-in list</UiButton>
      </div>
    </form>
  </section>
</template>

<style scoped>
.panel { max-width: 40rem; margin: var(--space-4) 0; padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); }
.panel h2 { margin: 0 0 var(--space-2); }
.panel h3 { margin-top: var(--space-5); }
.logo-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.file { cursor: pointer; }
.file input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.file:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
.risk { border-top: 1px solid var(--line); padding: var(--space-2) 0; }
.risk summary { cursor: pointer; font-weight: 600; }
.with-button { display: flex; align-items: end; gap: var(--space-3); }
.with-button > :first-child { flex: 1; min-width: 0; }
.with-button > .ui-button { margin-bottom: var(--space-3); }
.buttons { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); margin-top: var(--space-3); }
</style>
