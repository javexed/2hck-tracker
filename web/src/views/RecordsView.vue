<script setup lang="ts">
// The Group's or the section's papers (minutes, financial statements, plans) and its gear list.
import { computed, onMounted, reactive, ref } from 'vue'
import { EQUIPMENT_CONDITIONS, RECORD_KINDS, type EquipmentInput, type Records, type RecordKind } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'
import { toast } from '../lib/toast'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiEmpty, UiInput, UiPageHeading, UiSelect, UiTabs, UiTag, ask } from '../ui'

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
const kinds = computed(() => (Object.keys(RECORD_KINDS) as RecordKind[]).map((k) => ({ kind: k, title: RECORD_KINDS[k], list: r.value?.documents.filter((d) => d.kind === k) ?? [] })).filter((g) => g.list.length))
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

// Gear.
const blank = (): EquipmentInput => ({ name: '', quantity: 1, condition: 'good', location: '', notes: '' })
const editing = ref<number | 'new' | null>(null)
const g = ref<EquipmentInput>(blank())
const edit = (item?: Records['equipment'][number]) => { editing.value = item?.id ?? 'new'; g.value = item ? { name: item.name, quantity: item.quantity, condition: item.condition, location: item.location, notes: item.notes } : blank() }
async function saveGear() {
  const id = editing.value
  await run(() => (id === 'new' ? api.addEquipment(g.value) : api.saveEquipment(id as number, g.value)), 'Saved.')
  if (!problem.value) editing.value = null
}
const removeGear = async (id: number, name: string) => { if (await ask({ title: `Remove "${name}"?`, body: 'It comes off the gear list.', yes: 'Remove', danger: true })) void run(() => api.removeEquipment(id), 'Removed.') }
const print = () => window.print()
const tab = ref<'papers' | 'gear'>('papers')
const KINDS = (Object.keys(RECORD_KINDS) as RecordKind[]).map((k) => ({ value: k, label: RECORD_KINDS[k] }))
const CONDITIONS = (Object.keys(EQUIPMENT_CONDITIONS) as (keyof typeof EQUIPMENT_CONDITIONS)[]).map((c) => ({ value: c, label: EQUIPMENT_CONDITIONS[c] }))
const committeeOnly = computed({ get: () => d.audience === 'committee', set: (on) => { d.audience = on ? 'committee' : 'leaders' } })
</script>

<template>
  <UiPageHeading :title="`Records and gear${session.inSection}`">
    <UiButton v-if="tab === 'gear' && r?.equipment.length" variant="soft" @click="print">Print the list</UiButton>
    <UiButton v-if="tab === 'papers' && r?.may.file && !filing" @click="filing = true">File a paper</UiButton>
    <UiButton v-if="tab === 'gear' && r?.may.gear && editing === null" @click="edit()">Add an item</UiButton>
  </UiPageHeading>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <UiTabs v-if="r" v-model="tab" label="Records and gear" :tabs="[{ id: 'papers', label: 'Papers', count: r.documents.length }, { id: 'gear', label: 'Gear', count: r.equipment.length }]">
    <template #papers>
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
    <template #gear>
      <form v-if="editing !== null" class="form" @submit.prevent="saveGear">
        <div class="row">
          <UiInput v-model="g.name" label="What" maxlength="120" placeholder="4-person tent" />
          <UiInput v-model.number="g.quantity" label="How many" type="number" min="0" />
          <UiSelect v-model="g.condition" label="Condition" :options="CONDITIONS" />
        </div>
        <UiInput v-model="g.location" label="Where it is kept" optional maxlength="120" />
        <UiInput v-model="g.notes" label="Notes" optional maxlength="500" />
        <div class="row">
          <UiButton type="submit" :busy="busy">Save</UiButton>
          <UiButton variant="link" @click="editing = null">Cancel</UiButton>
        </div>
      </form>
      <table v-if="r.equipment.length">
        <thead><tr><th>What</th><th class="num">How many</th><th>Condition</th><th>Where</th><th>Notes</th><th v-if="r.may.gear" class="no-print"></th></tr></thead>
        <tbody>
          <tr v-for="item in r.equipment" :key="item.id">
            <td>{{ item.name }}</td><td class="num">{{ item.quantity }}</td>
            <td><UiTag :tone="item.condition === 'repair' ? 'problem' : item.condition === 'good' ? 'ok' : 'neutral'">{{ EQUIPMENT_CONDITIONS[item.condition] }}</UiTag></td>
            <td>{{ item.location }}</td><td class="small">{{ item.notes }}</td>
            <td v-if="r.may.gear" class="no-print"><UiButton variant="link" @click="edit(item)">Change</UiButton> <UiButton variant="link" :disabled="busy" @click="removeGear(item.id, item.name)">Remove</UiButton></td>
          </tr>
        </tbody>
      </table>
      <UiEmpty v-else-if="editing === null" title="No gear on the list yet">Tents, stoves and canoes go here.</UiEmpty>
    </template>
  </UiTabs>
</template>
