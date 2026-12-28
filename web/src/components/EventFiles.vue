<script setup lang="ts">
// Files on an event: kit lists, maps, plans. Hidden when there are none and nothing may be added.
import { onMounted, ref } from 'vue'
import { FILE_MAX_BYTES, type EventFile, type EventFiles, type FileAudience } from 'shared'
import { api, problemText } from '../api'

const props = defineProps<{ eventId: number }>()
const state = ref<EventFiles | null>(null)
const problem = ref('')
const busy = ref(false)
const audience = ref<FileAudience>('everyone')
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
}
const flip = (f: EventFile) => run(() => api.saveEventFile(props.eventId, f.fileId, { name: f.name, audience: f.audience === 'leaders' ? 'everyone' : 'leaders' }))
const remove = (f: EventFile) => confirm(`Remove ${f.name}?`) && run(() => api.removeEventFile(props.eventId, f.fileId))
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const KIND: Record<string, string> = { 'application/pdf': 'PDF', 'image/png': 'Picture', 'image/jpeg': 'Picture' }
const kind = (t: string) => KIND[t] ?? (t.includes('sheet') || t.includes('excel') ? 'Excel' : 'Word')
</script>

<template>
  <section v-if="state && (state.files.length || state.may.change)" aria-label="Files" class="files">
    <h2>Files <span v-if="state.files.length" class="count">{{ state.files.length }}</span></h2>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <ul class="plain-list">
      <li v-for="f in state.files" :key="f.fileId">
        <a :href="`/api/events/${eventId}/files/${f.fileId}`" download>{{ f.name }}</a>
        <span class="quiet small">{{ kind(f.type) }} · {{ size(f.bytes) }}</span>
        <span v-if="f.audience === 'leaders'" class="tag">Leaders only</span>
        <template v-if="state.may.change">
          <button type="button" class="link no-print" :disabled="busy" @click="flip(f)">{{ f.audience === 'leaders' ? 'Show to families' : 'Leaders only' }}</button>
          <button type="button" class="link no-print" :disabled="busy" @click="remove(f)">Remove</button>
        </template>
      </li>
    </ul>
    <div v-if="state.may.change" class="row no-print">
      <label>Add a file<input type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" :disabled="busy" @change="add" /></label>
      <label>For
        <select v-model="audience"><option value="everyone">Everyone</option><option value="leaders">Leaders only</option></select>
      </label>
    </div>
  </section>
</template>
