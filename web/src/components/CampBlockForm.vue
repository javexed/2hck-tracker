<script setup lang="ts">
// One thing on a camp's timetable: when, what, who runs it; a meal's menu; an
// activity's Program Area and badge work. A scout fills in the same form to suggest.
import { computed, onMounted, ref } from 'vue'
import { CAMP_BLOCK_KINDS, PROGRAM_AREAS, type BadgeDetail, type BadgeSummary, type CampBlockInput, withoutTags } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiField, UiInput, UiNotice, UiTextarea } from '../ui'

const props = defineProps<{ start: CampBlockInput; badgeIds: string[]; days: string[]; suggesting: boolean; busy: boolean; heading: string }>()
const emit = defineEmits<{ save: [input: CampBlockInput]; cancel: [] }>()
const f = ref<CampBlockInput>({ ...props.start, requirementIds: [...props.start.requirementIds] })
const problem = ref('')

// Badge work, as on an event: pick a badge, then tick what this covers.
const catalogue = ref<BadgeSummary[]>([])
const picked = ref<BadgeDetail[]>([])
const adding = ref('')
const tickable = (b: BadgeDetail) => b.requirements.filter((r) => r.counts && !/^tally:/.test(r.autoLogic))
const choices = computed(() => catalogue.value.filter((b) => !picked.value.some((p) => p.id === b.id)))
const groups = computed(() => [
  { label: 'Outdoor Adventure Skills', badges: choices.value.filter((b) => b.oasSkill) },
  { label: 'Other badges', badges: choices.value.filter((b) => !b.oasSkill) },
])
async function addBadge(id: string) {
  adding.value = ''
  if (!id || picked.value.some((p) => p.id === id)) return
  try {
    picked.value = [...picked.value, await api.badge(id)]
  } catch (e) {
    problem.value = problemText(e)
  }
}
const has = (id: string) => f.value.requirementIds.includes(id)
const tick = (id: string, on: boolean) => (f.value.requirementIds = on ? [...f.value.requirementIds, id] : f.value.requirementIds.filter((r) => r !== id))
function drop(b: BadgeDetail) {
  const ids = new Set(b.requirements.map((r) => r.id))
  f.value.requirementIds = f.value.requirementIds.filter((r) => !ids.has(r))
  picked.value = picked.value.filter((p) => p.id !== b.id)
}
const plain = (text: string) => withoutTags(text.replace(/\[\[?badge:[^\]|]*\|?([^\]]*)\]\]?/g, '$1').replace(/\*\*/g, ''))
onMounted(async () => {
  try {
    catalogue.value = await api.badges()
    for (const id of props.badgeIds) await addBadge(id)
  } catch (e) {
    problem.value = problemText(e)
  }
})

function save() {
  problem.value = ''
  const v = f.value
  if (!v.title.trim()) return (problem.value = 'Say what it is.')
  if (!v.starts) return (problem.value = 'Say when it starts.')
  if (v.ends && v.ends <= v.starts) return (problem.value = 'It ends before it starts. Something that runs past midnight goes on the next day.')
  const meal = v.kind === 'meal'
  emit('save', { ...v, title: v.title.trim(), ends: v.ends ?? '', menu: meal ? v.menu : '', shopping: meal ? v.shopping : '', area: v.kind === 'activity' ? v.area : '', requirementIds: v.kind === 'activity' ? v.requirementIds : [] })
}
</script>

<template>
  <form class="form camp-form" @submit.prevent="save">
    <strong>{{ heading }}</strong>
    <div class="ui-segmented" role="radiogroup" aria-label="What kind of thing">
      <label v-for="(name, key) in CAMP_BLOCK_KINDS" :key="key" :class="{ on: f.kind === key }"><input v-model="f.kind" type="radio" name="camp-kind" :value="key" /> {{ name }}</label>
    </div>
    <div class="row">
      <UiField v-slot="fl" label="Day"><select :id="fl.id" class="ui-input" v-model.number="f.day"><option v-for="(d, i) in days" :key="i" :value="i">{{ d }}</option></select></UiField>
      <UiInput v-model="f.starts" type="time" required label="Starts" />
      <UiInput v-model="f.ends" type="time" label="Ends" :required="false" />
    </div>
    <UiInput v-model="f.title" maxlength="120" :placeholder="f.kind === 'meal' ? 'Breakfast' : f.kind === 'activity' ? 'Map and compass hike' : 'Arrive and set up'" :label="`${f.kind === 'meal' ? 'Meal' : 'What'}`" :required="false" />
    <template v-if="f.kind === 'meal'">
      <UiTextarea v-model="f.menu" :rows="2" maxlength="1000" placeholder="Pancakes, fruit, hot chocolate" label="Menu" :required="false" />
      <UiTextarea v-model="f.shopping" :rows="4" maxlength="2000" placeholder="Pancake mix, 2 boxes" label="To buy, one thing a line" :required="false" />
    </template>
    <UiInput v-model="f.lead" maxlength="100" label="Who runs it" :required="false" />
    <UiTextarea v-model="f.notes" :rows="2" maxlength="1000" label="Notes" :required="false" />
    <template v-if="f.kind === 'activity'">
      <UiField v-slot="fl" label="Program Area"><select :id="fl.id" class="ui-input" v-model="f.area"><option value="">None</option><option v-for="a in PROGRAM_AREAS" :key="a.id" :value="a.id">{{ a.name }}</option></select></UiField>
      <fieldset>
        <legend>Badge work</legend>
        <div v-for="b in picked" :key="b.id" class="badge-pick">
          <div class="heading"><strong>{{ b.name }}</strong><UiButton variant="link" @click="drop(b)">Remove</UiButton></div>
          <ul class="plain-checks">
            <li v-for="r in tickable(b)" :key="r.id">
              <label class="check"><input type="checkbox" :checked="has(r.id)" @change="tick(r.id, ($event.target as HTMLInputElement).checked)" /> <span><strong>{{ r.code }}</strong> {{ plain(r.text) }}</span></label>
            </li>
          </ul>
        </div>
        <UiField v-slot="fl" label="Add a badge"><select :id="fl.id" class="ui-input" v-model="adding" @change="addBadge(adding)">
            <option value="">Choose…</option>
            <optgroup v-for="g in groups" :key="g.label" :label="g.label">
              <option v-for="b in g.badges" :key="b.id" :value="b.id">{{ b.name }}</option>
            </optgroup>
          </select></UiField>
      </fieldset>
    </template>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div class="row tight">
      <UiButton type="submit" :disabled="busy">{{ suggesting ? 'Send the suggestion' : 'Save' }}</UiButton>
      <UiButton variant="soft" @click="emit('cancel')">Cancel</UiButton>
    </div>
  </form>
</template>
