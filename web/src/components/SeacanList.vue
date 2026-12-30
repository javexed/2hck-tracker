<script setup lang="ts">
// The seacan: gear the whole Group shares. Any Scouter takes some out for their section and brings it back;
// Senior Scouters and the Committee keep the list.
import { computed, onMounted, ref } from 'vue'
import { EQUIPMENT_CONDITIONS, type EquipmentInput, type Seacan } from 'shared'
import { api, problemText } from '../api'
import { toast } from '../lib/toast'
import { UiButton, UiEmpty, UiInput, UiNotice, UiSelect, UiTag, ask } from '../ui'

const s = ref<Seacan | null>(null)
const problem = ref('')
const busy = ref(false)
onMounted(async () => { try { s.value = await api.seacan() } catch (e) { problem.value = problemText(e) } })
async function run(action: () => Promise<Seacan>, said: string) {
  busy.value = true; problem.value = ''
  try { s.value = await action(); toast(said); return true } catch (e) { problem.value = problemText(e); return false } finally { busy.value = false }
}
type Item = Seacan['items'][number]
const overdue = computed(() => s.value?.loans.filter((l) => l.overdue).length ?? 0)

// Taking out: how many, what for, back by.
const taking = ref<{ id: number; quantity: number; purpose: string; dueOn: string } | null>(null)
const take = (i: Item) => { taking.value = { id: i.id, quantity: 1, purpose: '', dueOn: '' }; editing.value = null }
async function saveTake() {
  const t = taking.value!
  if (await run(() => api.seacanOut(t.id, { quantity: Number(t.quantity) || 1, purpose: t.purpose, dueOn: t.dueOn || null }), `Taken out for ${s.value!.section}.`)) taking.value = null
}
// Bringing back, with a word when something is damaged or missing.
const returning = ref<{ id: number; note: string } | null>(null)
async function saveReturn() {
  const r = returning.value!
  if (await run(() => api.seacanIn(r.id, r.note), 'Back in the seacan.')) returning.value = null
}

const blank = (): EquipmentInput => ({ name: '', quantity: 1, condition: 'good', location: '', notes: '' })
const editing = ref<number | 'new' | null>(null)
const g = ref<EquipmentInput>(blank())
const edit = (item?: Item) => { taking.value = null; editing.value = item?.id ?? 'new'; g.value = item ? { name: item.name, quantity: item.quantity, condition: item.condition, location: item.location, notes: item.notes } : blank() }
async function save() {
  const id = editing.value
  if (await run(() => (id === 'new' ? api.addSeacan(g.value) : api.saveSeacan(id as number, g.value)), 'Saved.')) editing.value = null
}
const remove = async (i: Item) => { if (await ask({ title: `Remove "${i.name}"?`, body: 'It comes off the seacan list.', yes: 'Remove', danger: true })) void run(() => api.removeSeacan(i.id), 'Removed.') }
const CONDITIONS = (Object.keys(EQUIPMENT_CONDITIONS) as (keyof typeof EQUIPMENT_CONDITIONS)[]).map((c) => ({ value: c, label: EQUIPMENT_CONDITIONS[c] }))
const print = () => window.print()
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="s">
    <UiNotice v-if="overdue" tone="warn"><strong>{{ overdue }}</strong> {{ overdue === 1 ? 'loan is' : 'loans are' }} past the day set for bringing back.</UiNotice>
    <div class="row no-print">
      <UiButton v-if="s.may.keep && editing === null" @click="edit()">Add an item</UiButton>
      <UiButton v-if="s.items.length" variant="soft" @click="print">Print the list</UiButton>
    </div>
    <form v-if="editing !== null" class="form" @submit.prevent="save">
      <div class="row">
        <UiInput v-model="g.name" label="What" maxlength="120" placeholder="Dining shelter" />
        <UiInput v-model.number="g.quantity" label="How many" type="number" min="0" />
        <UiSelect v-model="g.condition" label="Condition" :options="CONDITIONS" />
      </div>
      <UiInput v-model="g.location" label="Where in the seacan" optional maxlength="120" />
      <UiInput v-model="g.notes" label="Notes" optional maxlength="500" />
      <div class="row"><UiButton type="submit" :busy="busy">Save</UiButton><UiButton variant="link" @click="editing = null">Cancel</UiButton></div>
    </form>

    <section v-if="s.loans.length" aria-label="Out now">
      <h2>Out now <span class="count">{{ s.loans.length }}</span></h2>
      <div v-for="l in s.loans" :key="l.id" class="loan">
        <div class="top">
          <div><strong>{{ l.quantity }} × {{ l.name }}</strong><div class="quiet small">{{ l.section }}<template v-if="l.purpose"> · {{ l.purpose }}</template> · {{ l.takenBy }}, {{ l.takenOn }}</div></div>
          <UiTag v-if="l.dueOn" :tone="l.overdue ? 'problem' : 'neutral'">{{ l.overdue ? 'Was due' : 'Back by' }} {{ l.dueOn }}</UiTag>
        </div>
        <form v-if="returning?.id === l.id" class="row no-print" @submit.prevent="saveReturn">
          <UiInput v-model="returning.note" label="Anything damaged or missing?" optional maxlength="300" />
          <UiButton type="submit" :busy="busy">Back in</UiButton><UiButton variant="link" @click="returning = null">Cancel</UiButton>
        </form>
        <div v-else-if="l.mine && s.may.use" class="row no-print"><UiButton variant="soft" @click="returning = { id: l.id, note: '' }">Bring back</UiButton></div>
      </div>
    </section>

    <h2 v-if="s.items.length">In the seacan <span class="count">{{ s.items.length }}</span></h2>
    <div v-for="i in s.items" :key="i.id" class="loan">
      <div class="top">
        <div><strong>{{ i.name }}</strong><div class="quiet small">{{ i.owner }}<template v-if="i.location"> · {{ i.location }}</template><template v-if="i.notes"> · {{ i.notes }}</template></div></div>
        <div class="tags"><UiTag :tone="i.quantity - i.out > 0 ? 'ok' : 'warn'">{{ i.quantity - i.out }} of {{ i.quantity }} in</UiTag><UiTag v-if="i.condition !== 'good'" :tone="i.condition === 'repair' ? 'problem' : 'neutral'">{{ EQUIPMENT_CONDITIONS[i.condition] }}</UiTag></div>
      </div>
      <form v-if="taking?.id === i.id" class="row no-print" @submit.prevent="saveTake">
        <UiInput v-model.number="taking.quantity" label="How many" type="number" min="1" :max="i.quantity - i.out" class="short" />
        <UiInput v-model="taking.purpose" label="What for" optional maxlength="120" placeholder="Winter camp" />
        <UiInput v-model="taking.dueOn" label="Back by" type="date" optional />
        <UiButton type="submit" :busy="busy">Take out for {{ s.section }}</UiButton><UiButton variant="link" @click="taking = null">Cancel</UiButton>
      </form>
      <div v-else class="row no-print">
        <UiButton v-if="s.may.use && i.quantity - i.out > 0 && i.condition !== 'retired'" variant="soft" @click="take(i)">Take out</UiButton>
        <template v-if="s.may.keep && i.owner === 'Group'"><UiButton variant="link" @click="edit(i)">Change</UiButton><UiButton variant="link" :disabled="busy" @click="remove(i)">Remove</UiButton></template>
      </div>
    </div>
    <UiEmpty v-if="!s.items.length && editing === null" title="Nothing in the seacan yet">Gear the whole Group shares goes here.</UiEmpty>
  </template>
</template>

<style scoped>
.loan { border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-3); margin-bottom: var(--space-2); background: var(--card); }
.top { display: flex; align-items: start; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
.tags { display: flex; gap: var(--space-1); flex-wrap: wrap; }
.loan .row { margin-top: var(--space-2); align-items: end; }
</style>
