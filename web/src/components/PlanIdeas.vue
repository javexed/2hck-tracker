<script setup lang="ts">
// Activity ideas: find one by program area, place and time; add the group's own; start an event from one.
import { computed, reactive, ref } from 'vue'
import { IDEA_PLACE_LABELS, PROGRAM_AREAS, type IdeaInput, type Planning } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiEmpty, UiField, UiInput, UiNotice, UiTag, UiTextarea, ask, toast } from '../ui'

const props = defineProps<{ plan: Planning }>()
const emit = defineEmits<{ update: [plan: Planning] }>()
type Idea = Planning['ideas'][number]
const AREA = Object.fromEntries(PROGRAM_AREAS.map((a) => [a.id, a.name])) as Record<string, string>
const find = reactive({ q: '', area: '', place: '', within: 0 })
const found = computed(() => {
  const q = find.q.trim().toLowerCase()
  return props.plan.ideas.filter((i) =>
    (!q || `${i.title} ${i.description} ${i.materials}`.toLowerCase().includes(q)) && (!find.area || i.area === find.area)
    && (!find.place || i.place === find.place || i.place === 'either') && (!find.within || (i.minutes !== null && i.minutes <= find.within)))
})
const problem = ref('')
const busy = ref(false)
const editing = ref<number | 'new' | null>(null)
const blank = (): IdeaInput => ({ title: '', description: '', area: '', minutes: null, place: 'either', materials: '' })
const f = reactive(blank())
function edit(i?: Idea) {
  Object.assign(f, i ? { title: i.title, description: i.description, area: i.area, minutes: i.minutes, place: i.place, materials: i.materials } : blank())
  editing.value = i?.id ?? 'new'
}
async function run(action: () => Promise<Planning>, said: string) {
  busy.value = true; problem.value = ''
  try { emit('update', await action()); toast(said); return true } catch (e) { problem.value = problemText(e); return false } finally { busy.value = false }
}
async function save() {
  const id = editing.value === 'new' ? null : editing.value
  if (await run(() => api.saveIdea(id, { ...f, minutes: f.minutes ? Number(f.minutes) : null }), 'Saved.')) editing.value = null
}
const remove = async (i: Idea) => { if (await ask({ title: `Remove “${i.title}”?`, body: 'The idea is deleted for every section.', yes: 'Remove', danger: true })) void run(() => api.removeIdea(i.id), 'Removed.') }
const planIt = (i: Idea) => `/events/new?${new URLSearchParams({ title: i.title, about: [i.description, i.materials ? `Bring: ${i.materials}` : ''].filter(Boolean).join('\n\n'), area: i.area }).toString()}`
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <form v-if="editing !== null" class="form" @submit.prevent="save">
    <UiInput v-model="f.title" label="Activity" maxlength="150" />
    <UiTextarea v-model="f.description" label="How it runs" :rows="3" maxlength="4000" :required="false" />
    <div class="row">
      <UiField v-slot="fl" label="Program area"><select :id="fl.id" v-model="f.area" class="ui-input"><option value="">Not said</option><option v-for="a in PROGRAM_AREAS" :key="a.id" :value="a.id">{{ a.name }}</option></select></UiField>
      <UiField v-slot="fl" label="Where"><select :id="fl.id" v-model="f.place" class="ui-input"><option v-for="(label, p) in IDEA_PLACE_LABELS" :key="p" :value="p">{{ label }}</option></select></UiField>
      <UiInput v-model="f.minutes" label="Minutes" type="number" min="1" max="1440" :required="false" />
    </div>
    <UiInput v-model="f.materials" label="What to bring" maxlength="1000" :required="false" />
    <div class="row"><UiButton type="submit" :busy="busy">Save</UiButton><UiButton variant="link" @click="editing = null">Cancel</UiButton></div>
  </form>
  <template v-else>
    <div class="form row finder no-print">
      <UiInput v-model="find.q" label="Find" placeholder="knots, cooking, night…" :required="false" />
      <UiField v-slot="fl" label="Program area"><select :id="fl.id" v-model="find.area" class="ui-input"><option value="">Any</option><option v-for="a in PROGRAM_AREAS" :key="a.id" :value="a.id">{{ a.name }}</option></select></UiField>
      <UiField v-slot="fl" label="Where"><select :id="fl.id" v-model="find.place" class="ui-input"><option value="">Anywhere</option><option value="indoor">Indoors</option><option value="outdoor">Outdoors</option></select></UiField>
      <UiField v-slot="fl" label="Time"><select :id="fl.id" v-model.number="find.within" class="ui-input"><option :value="0">Any length</option><option :value="15">15 minutes or less</option><option :value="30">30 minutes or less</option><option :value="60">An hour or less</option></select></UiField>
    </div>
    <div class="row"><span class="quiet" role="status">{{ found.length }} {{ found.length === 1 ? 'idea' : 'ideas' }}</span><UiButton v-if="plan.may.change" variant="soft" @click="edit()">Add an idea</UiButton></div>
    <UiEmpty v-if="!found.length" title="Nothing matches">Try fewer filters, or add the idea you had in mind.</UiEmpty>
    <article v-for="i in found" :key="i.id" class="idea">
      <h2>{{ i.title }}</h2>
      <div class="tags"><UiTag v-if="AREA[i.area]" tone="section">{{ AREA[i.area] }}</UiTag><UiTag>{{ IDEA_PLACE_LABELS[i.place] }}</UiTag><UiTag v-if="i.minutes">{{ i.minutes }} min</UiTag></div>
      <p v-if="i.description" class="pre">{{ i.description }}</p>
      <p v-if="i.materials" class="quiet">Bring: {{ i.materials }}</p>
      <div class="row no-print">
        <UiButton v-if="plan.may.change" variant="soft" :to="planIt(i)">Plan it</UiButton>
        <template v-if="plan.may.change"><UiButton variant="link" @click="edit(i)">Change</UiButton><UiButton variant="link" :disabled="busy" @click="remove(i)">Remove</UiButton></template>
        <span class="quiet small">{{ i.addedBy }}</span>
      </div>
    </article>
  </template>
</template>

<style scoped>
.finder { align-items: end; }
.idea { border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: var(--space-3) var(--space-4); margin: var(--space-3) 0; }
.idea h2 { font-size: 1.05rem; margin: 0 0 var(--space-2); }
.idea p { margin: var(--space-2) 0; }
.tags { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.pre { white-space: pre-wrap; }
</style>
