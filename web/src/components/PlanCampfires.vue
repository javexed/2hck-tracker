<script setup lang="ts">
// Campfire programmes: a running order of songs, skits and yells, with who leads each and how long it takes.
import { computed, reactive, ref } from 'vue'
import { CAMPFIRE_KINDS, type CampfireInput, type CampfireItem, type Planning } from 'shared'
import { api, problemText } from '../api'
import { day } from '../lib/dates'
import { UiButton, UiEmpty, UiField, UiInput, UiNotice, UiTextarea, ask, toast } from '../ui'

const props = defineProps<{ plan: Planning }>()
const emit = defineEmits<{ update: [plan: Planning] }>()
type Fire = Planning['campfires'][number]
const KINDS = Object.keys(CAMPFIRE_KINDS) as CampfireItem['kind'][]
const problem = ref('')
const busy = ref(false)
const open = ref<number | null>(null)
const shown = computed(() => props.plan.campfires.find((c) => c.id === open.value) ?? null)
const editing = ref<number | 'new' | null>(null)
const blank = (): CampfireInput => ({ title: '', eventId: null, heldOn: null, notes: '', items: [{ kind: 'opening', title: '', who: '', minutes: null, notes: '' }, { kind: 'closing', title: '', who: '', minutes: null, notes: '' }] })
const f = reactive(blank())
function edit(c?: Fire) {
  Object.assign(f, c ? { title: c.title, eventId: c.eventId, heldOn: c.heldOn, notes: c.notes, items: c.items.map((i) => ({ ...i })) } : blank())
  editing.value = c?.id ?? 'new'
}
const add = () => f.items.splice(Math.max(0, f.items.length - (f.items.at(-1)?.kind === 'closing' ? 1 : 0)), 0, { kind: 'song', title: '', who: '', minutes: null, notes: '' })
const shift = (i: number, by: number) => { const [x] = f.items.splice(i, 1); f.items.splice(i + by, 0, x!) }
const total = (items: CampfireItem[]) => items.reduce((n, i) => n + (Number(i.minutes) || 0), 0)
async function run(action: () => Promise<Planning>, said: string) {
  busy.value = true; problem.value = ''
  try { const next = await action(); emit('update', next); toast(said); return next } catch (e) { problem.value = problemText(e); return null } finally { busy.value = false }
}
async function save() {
  const id = editing.value === 'new' ? null : editing.value
  const input: CampfireInput = { ...f, heldOn: f.heldOn || null, items: f.items.filter((i) => i.title.trim() || i.who.trim() || i.notes.trim()).map((i) => ({ ...i, minutes: i.minutes ? Number(i.minutes) : null })) }
  const next = await run(() => api.saveCampfire(id, input), 'Saved.')
  if (next) { open.value = id ?? next.campfires[0]?.id ?? null; editing.value = null }
}
const remove = async (c: Fire) => { if (await ask({ title: `Remove “${c.title}”?`, body: 'The programme is deleted.', yes: 'Remove', danger: true })) { if (await run(() => api.removeCampfire(c.id), 'Removed.')) open.value = null } }
const copy = (c: Fire) => { edit(c); f.title = `${c.title} (copy)`; f.eventId = null; f.heldOn = null; editing.value = 'new' }
const print = () => window.print()
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <form v-if="editing !== null" class="form" @submit.prevent="save">
    <div class="row">
      <UiInput v-model="f.title" label="Campfire" placeholder="Fall camp, Saturday night" maxlength="150" />
      <UiField v-slot="fl" label="At event"><select :id="fl.id" v-model="f.eventId" class="ui-input"><option :value="null">None</option><option v-for="e in plan.events" :key="e.id" :value="e.id">{{ e.title }} ({{ day(e.startsAt) }})</option></select></UiField>
      <UiInput v-model="f.heldOn" label="Date" type="date" :required="false" />
    </div>
    <p class="quiet small">Start lively while the fire is high. Wind down to quiet songs and a reflection as it burns low.</p>
    <fieldset v-for="(item, i) in f.items" :key="i" class="item">
      <legend>{{ i + 1 }}</legend>
      <div class="row">
        <UiField v-slot="fl" label="Kind"><select :id="fl.id" v-model="item.kind" class="ui-input"><option v-for="k in KINDS" :key="k" :value="k">{{ CAMPFIRE_KINDS[k] }}</option></select></UiField>
        <UiInput v-model="item.title" label="What" maxlength="150" :required="false" />
        <UiInput v-model="item.who" label="Led by" maxlength="80" :required="false" />
        <UiInput v-model="item.minutes" label="Minutes" type="number" min="1" max="120" :required="false" />
      </div>
      <UiInput v-model="item.notes" label="Notes" maxlength="1000" :required="false" />
      <div class="row">
        <UiButton variant="link" :disabled="i === 0" :aria-label="`Move item ${i + 1} up`" @click="shift(i, -1)">Up</UiButton>
        <UiButton variant="link" :disabled="i === f.items.length - 1" :aria-label="`Move item ${i + 1} down`" @click="shift(i, 1)">Down</UiButton>
        <UiButton variant="link" :aria-label="`Remove item ${i + 1}`" @click="f.items.splice(i, 1)">Remove</UiButton>
      </div>
    </fieldset>
    <div class="row"><UiButton variant="soft" @click="add">Add an item</UiButton><span class="quiet">About {{ total(f.items) }} minutes</span></div>
    <UiTextarea v-model="f.notes" label="Notes" :rows="2" maxlength="2000" :required="false" />
    <div class="row"><UiButton type="submit" :busy="busy">Save</UiButton><UiButton variant="link" @click="editing = null">Cancel</UiButton></div>
  </form>

  <template v-else-if="shown">
    <div class="row no-print"><UiButton variant="link" @click="open = null">← All campfires</UiButton></div>
    <h2>{{ shown.title }}</h2>
    <p class="quiet"><template v-if="shown.heldOn">{{ day(`${shown.heldOn}T12:00:00`) }} · </template><template v-if="shown.eventId"><RouterLink :to="`/events/${shown.eventId}`">{{ shown.eventTitle }}</RouterLink> · </template>about {{ total(shown.items) }} minutes</p>
    <div class="wide"><table class="order">
      <thead><tr><th></th><th>Kind</th><th>What</th><th>Led by</th><th class="num">Min</th></tr></thead>
      <tbody><tr v-for="(item, i) in shown.items" :key="i"><td class="num">{{ i + 1 }}</td><td>{{ CAMPFIRE_KINDS[item.kind] }}</td><td>{{ item.title }}<div v-if="item.notes" class="quiet small">{{ item.notes }}</div></td><td>{{ item.who }}</td><td class="num">{{ item.minutes ?? '' }}</td></tr></tbody>
    </table></div>
    <p v-if="shown.notes" class="pre">{{ shown.notes }}</p>
    <div class="row no-print">
      <UiButton variant="soft" @click="print">Print</UiButton>
      <template v-if="plan.may.change"><UiButton variant="soft" @click="edit(shown)">Change</UiButton><UiButton variant="link" @click="copy(shown)">Copy to a new one</UiButton><UiButton variant="link" :disabled="busy" @click="remove(shown)">Remove</UiButton></template>
    </div>
  </template>

  <template v-else>
    <div v-if="plan.may.change" class="row"><UiButton @click="edit()">Plan a campfire</UiButton></div>
    <UiEmpty v-if="!plan.campfires.length" title="No campfires planned yet">Build a running order of songs, skits and yells, and who leads each one.</UiEmpty>
    <ul class="plain-list fires">
      <li v-for="c in plan.campfires" :key="c.id"><button type="button" class="fire" @click="open = c.id"><strong>{{ c.title }}</strong><span class="quiet small">{{ [c.heldOn ? day(`${c.heldOn}T12:00:00`) : '', c.eventTitle, `${c.items.length} items`, `${total(c.items)} min`].filter(Boolean).join(' · ') }}</span></button></li>
    </ul>
  </template>
</template>

<style scoped>
.item { border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-2) var(--space-3); margin: 0 0 var(--space-2); }
.fires { margin-top: var(--space-3); }
.fire { display: grid; gap: 2px; width: 100%; text-align: left; border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); color: inherit; font: inherit; padding: var(--space-3) var(--space-4); margin-bottom: var(--space-2); cursor: pointer; }
.fire:hover { border-color: var(--accent); }
.wide { overflow-x: auto; }
.order { border-collapse: collapse; width: 100%; }
.order th, .order td { text-align: left; padding: var(--space-2); border-top: 1px solid var(--line); vertical-align: top; }
.order .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pre { white-space: pre-wrap; }
</style>
