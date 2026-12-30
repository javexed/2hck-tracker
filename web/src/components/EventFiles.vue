<script setup lang="ts">
// Files on an event: kit lists, maps, plans. Hidden when there are none and nothing may be added.
import { onMounted, ref } from 'vue'
import { FILE_MAX_BYTES, type EventFile, type EventFiles, type FileAudience } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiField, UiNotice, UiTag, ask } from '../ui'

const props = defineProps<{ eventId: number }>()
const state = ref<EventFiles | null>(null)
const problem = ref('')
const busy = ref(false)
const audience = ref<FileAudience>('everyone')
const adding = ref(false)
onMounted(async () => {
  state.value = await api.eventFiles(props.eventId).catch(() => null)
})
async function run(action: () => Promise<EventFiles>) {
  busy.value = true
  problem.value = ''
  try {
    state.value = await action()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
async function add(ev: Event) {
  const input = ev.target as HTMLInputElement
  for (const file of [...(input.files ?? [])]) {
    if (file.size > FILE_MAX_BYTES) { problem.value = `${file.name} is over ${FILE_MAX_BYTES / 1024 / 1024} MB.`; continue }
    await run(() => api.addEventFile(props.eventId, file, audience.value))
  }
  input.value = ''
  if (!problem.value) adding.value = false
}
const flip = (f: EventFile) => run(() => api.saveEventFile(props.eventId, f.fileId, { name: f.name, audience: f.audience === 'leaders' ? 'everyone' : 'leaders' }))
const remove = async (f: EventFile) => (await ask({ title: `Remove ${f.name}?`, yes: 'Remove', danger: true })) && run(() => api.removeEventFile(props.eventId, f.fileId))
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const KIND: Record<string, string> = { 'application/pdf': 'PDF', 'image/png': 'Picture', 'image/jpeg': 'Picture' }
const kind = (t: string) => KIND[t] ?? (t.includes('sheet') || t.includes('excel') ? 'Excel' : 'Word')
</script>

<template>
  <section v-if="state && (state.files.length || state.may.change)" aria-label="Files" class="files">
    <h2 v-if="state.files.length || adding">Files <span v-if="state.files.length" class="count">{{ state.files.length }}</span></h2>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <ul class="plain-list">
      <li v-for="f in state.files" :key="f.fileId">
        <a :href="`/api/events/${eventId}/files/${f.fileId}`" download>{{ f.name }}</a>
        <span class="quiet small">{{ kind(f.type) }} · {{ size(f.bytes) }}</span>
        <UiTag v-if="f.audience === 'leaders'">Leaders only</UiTag>
        <template v-if="state.may.change">
          <UiButton variant="link" class="no-print" :disabled="busy" @click="flip(f)">{{ f.audience === 'leaders' ? 'Show to families' : 'Leaders only' }}</UiButton>
          <UiButton variant="link" class="no-print" :disabled="busy" @click="remove(f)">Remove</UiButton>
        </template>
      </li>
    </ul>
    <div v-if="state.may.change && adding" class="row no-print">
      <label>Add a file<input type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" :disabled="busy" @change="add" /></label>
      <UiField v-slot="fl" label="For"><select :id="fl.id" class="ui-input" v-model="audience"><option value="everyone">Everyone</option><option value="leaders">Leaders only</option></select></UiField>
      <UiButton variant="link" @click="adding = false; problem = ''">Cancel</UiButton>
    </div>
    <div v-else-if="state.may.change" class="row no-print"><UiButton variant="soft" class="small" @click="adding = true">Add a file</UiButton></div>
  </section>
</template>
