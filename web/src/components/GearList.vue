<script setup lang="ts">
// The gear list: what the section or the Group owns, how many, in what condition and where it is kept.
import { onMounted, ref } from 'vue'
import { EQUIPMENT_CONDITIONS, type EquipmentInput, type Records } from 'shared'
import { api, problemText } from '../api'
import { toast } from '../lib/toast'
import { UiButton, UiEmpty, UiInput, UiNotice, UiSelect, UiTag, ask } from '../ui'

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
const CONDITIONS = (Object.keys(EQUIPMENT_CONDITIONS) as (keyof typeof EQUIPMENT_CONDITIONS)[]).map((c) => ({ value: c, label: EQUIPMENT_CONDITIONS[c] }))
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="r">
    <div class="row no-print">
      <UiButton v-if="r.may.gear && editing === null" @click="edit()">Add an item</UiButton>
      <UiButton v-if="r.equipment.length" variant="soft" @click="print">Print the list</UiButton>
    </div>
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
  <div v-if="r.equipment.length" class="wide"><table>
    <thead><tr><th>What</th><th class="num">How many</th><th>Condition</th><th>Where</th><th>Notes</th><th v-if="r.may.gear" class="no-print"></th></tr></thead>
    <tbody>
      <tr v-for="item in r.equipment" :key="item.id">
        <td>{{ item.name }} <UiTag v-if="item.inSeacan" tone="section">In the seacan</UiTag></td><td class="num">{{ item.quantity }}</td>
        <td><UiTag :tone="item.condition === 'repair' ? 'problem' : item.condition === 'good' ? 'ok' : 'neutral'">{{ EQUIPMENT_CONDITIONS[item.condition] }}</UiTag></td>
        <td>{{ item.location }}</td><td class="small">{{ item.notes }}</td>
        <td v-if="r.may.gear" class="no-print"><div class="actions"><UiButton variant="link" @click="edit(item)">Change</UiButton> <UiButton v-if="r.may.seacan" variant="link" :disabled="busy" @click="run(() => api.shareEquipment(item.id, !item.inSeacan), item.inSeacan ? 'Taken back from the seacan.' : 'In the seacan: other sections can take it out.')">{{ item.inSeacan ? 'Take back' : 'Put in seacan' }}</UiButton> <UiButton variant="link" :disabled="busy" @click="removeGear(item.id, item.name)">Remove</UiButton></div></td>
      </tr>
    </tbody>
  </table></div>
  <UiEmpty v-else-if="editing === null" title="No gear on the list yet">Tents, stoves and canoes go here.</UiEmpty>
  </template>
</template>

<style scoped>
.actions { display: flex; flex-wrap: nowrap; justify-content: flex-end; gap: var(--space-1) var(--space-3); white-space: nowrap; }
th, td { padding-right: var(--space-3); }
</style>