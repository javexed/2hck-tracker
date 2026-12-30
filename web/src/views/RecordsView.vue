<script setup lang="ts">
// The Group's or the section's papers: minutes, agendas, financial statements, plans.
import { computed, onMounted, reactive, ref } from 'vue'
import { RECORD_KINDS, type Records, type RecordKind } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'
import { toast } from '../lib/toast'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiEmpty, UiInput, UiNotice, UiPageHeading, UiSelect, UiTag, ask } from '../ui'

const session = useSession()
const r = ref<Records | null>(null)
const problem = ref('')
const busy = ref(false)
onMounted(async () => { try { r.value = await api.records() } catch (e) { problem.value = problemText(e) } })
async function run(action: () => Promise<Records>, said: string) {
  busy.value = true
  problem.value = ''
  try { r.value = await action(); toast(said) } catch (e) { problem.value = problemText(e) }
  busy.value = false
}

// Papers, newest first under each kind.
// Financial statements are kept with the books, for those who open them.
const inBooks = computed(() => session.handlesMoney || session.decidesForms)
const kinds = computed(() => (Object.keys(RECORD_KINDS) as RecordKind[]).filter((k) => !(k === 'financial' && inBooks.value)).map((k) => ({ kind: k, title: RECORD_KINDS[k], list: r.value?.documents.filter((d) => d.kind === k) ?? [] })).filter((g) => g.list.length))
const size = (bytes: number) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`)
const filing = ref(false)
const d = reactive({ title: '', kind: 'minutes' as RecordKind, onDay: today(), audience: 'leaders' as 'leaders' | 'committee', file: null as File | null })
const picked = (e: Event) => { d.file = (e.target as HTMLInputElement).files?.[0] ?? null; if (d.file && !d.title) d.title = d.file.name.replace(/\.[a-z0-9]+$/i, '') }
async function file() {
  if (!d.file) return
  await run(() => api.fileRecord(d.file!, { title: d.title, kind: d.kind, onDay: d.onDay, audience: d.audience }), 'Filed.')
  if (!problem.value) { filing.value = false; d.title = ''; d.file = null }
}
const removeDoc = async (id: number, title: string) => { if (await ask({ title: `Remove "${title}"?`, body: 'The paper is taken out of the records.', yes: 'Remove', danger: true })) void run(() => api.removeRecord(id), 'Removed.') }

const KINDS = (Object.keys(RECORD_KINDS) as RecordKind[]).filter((k) => !(k === 'financial' && (session.handlesMoney || session.decidesForms))).map((k) => ({ value: k, label: RECORD_KINDS[k] }))
const committeeOnly = computed({ get: () => d.audience === 'committee', set: (on) => { d.audience = on ? 'committee' : 'leaders' } })
</script>

<template>
  <UiPageHeading :title="`Papers${session.inSection}`">
    <UiButton v-if="r?.may.file && !filing" @click="filing = true">File a paper</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="r">
    <form v-if="filing" class="form" @submit.prevent="file">
      <h2>File a paper</h2>
      <label>File <span class="quiet small">PDF, Word, Excel, PNG or JPEG</span><input type="file" required accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" @change="picked" /></label>
      <UiInput v-model="d.title" label="Title" maxlength="150" />
      <div class="row">
        <UiSelect v-model="d.kind" label="Kind" :options="KINDS" />
        <UiInput v-model="d.onDay" label="Date" type="date" />
      </div>
      <UiCheck v-model="committeeOnly">For the Committee only</UiCheck>
      <div class="row">
        <UiButton type="submit" :busy="busy" :disabled="!d.file">File it</UiButton>
        <UiButton variant="link" @click="filing = false">Cancel</UiButton>
      </div>
    </form>
    <p v-if="inBooks" class="quiet">Financial statements are kept with the <RouterLink to="/books?show=statements">Books</RouterLink>.</p>
    <section v-for="k in kinds" :key="k.kind" :aria-label="k.title">
      <h2>{{ k.title }} <span class="count">{{ k.list.length }}</span></h2>
      <table>
        <tbody>
          <tr v-for="doc in k.list" :key="doc.id">
            <td><a :href="`/api/records/${doc.id}/file`" download>{{ doc.title }}</a> <UiTag v-if="doc.audience === 'committee'">Committee only</UiTag></td>
            <td class="quiet">{{ day(doc.onDay + 'T12:00:00') }}</td>
            <td class="quiet small">{{ size(doc.bytes) }} · filed by {{ doc.addedBy }}</td>
            <td v-if="r.may.file"><UiButton variant="link" :disabled="busy" @click="removeDoc(doc.id, doc.title)">Remove</UiButton></td>
          </tr>
        </tbody>
      </table>
    </section>
    <UiEmpty v-if="!r.documents.length && !filing" title="No papers filed yet">Minutes, financial statements and plans are kept here.</UiEmpty>
  </template>
</template>
