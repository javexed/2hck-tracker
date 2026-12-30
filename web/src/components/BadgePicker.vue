<script setup lang="ts">
// Badge work: pick a badge, then tick which of its requirements this covers.
import { withoutTags } from 'shared'
import { computed, onMounted, ref } from 'vue'
import type { BadgeDetail, BadgeSummary } from 'shared'
import { api } from '../api'
import { UiButton, UiField } from '../ui'

const ids = defineModel<string[]>({ required: true })
const props = defineProps<{ badgeIds: string[] }>()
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
  } catch { /* a badge that is gone is left out */ }
}
const tick = (id: string, on: boolean) => (ids.value = on ? [...ids.value, id] : ids.value.filter((r) => r !== id))
function drop(b: BadgeDetail) {
  const own = new Set(b.requirements.map((r) => r.id))
  ids.value = ids.value.filter((r) => !own.has(r))
  picked.value = picked.value.filter((p) => p.id !== b.id)
}
const plain = (text: string) => withoutTags(text.replace(/\[\[?badge:[^\]|]*\|?([^\]]*)\]\]?/g, '$1').replace(/\*\*/g, ''))
onMounted(async () => {
  catalogue.value = await api.badges().catch(() => [])
  for (const id of props.badgeIds) await addBadge(id)
})
</script>

<template>
  <div v-for="b in picked" :key="b.id" class="badge-pick">
    <div class="heading"><strong>{{ b.name }}</strong><UiButton variant="link" @click="drop(b)">Remove</UiButton></div>
    <ul class="plain-checks">
      <li v-for="r in tickable(b)" :key="r.id">
        <label class="check"><input type="checkbox" :checked="ids.includes(r.id)" @change="tick(r.id, ($event.target as HTMLInputElement).checked)" /> <span><strong>{{ r.code }}</strong> {{ plain(r.text) }}</span></label>
      </li>
    </ul>
  </div>
  <UiField v-slot="fl" label="Add a badge"><select :id="fl.id" class="ui-input" v-model="adding" @change="addBadge(adding)">
      <option value="">Choose…</option>
      <optgroup v-for="g in groups" :key="g.label" :label="g.label">
        <option v-for="b in g.badges" :key="b.id" :value="b.id">{{ b.name }}</option>
      </optgroup>
    </select></UiField>
</template>
