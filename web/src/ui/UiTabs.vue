<script setup lang="ts" generic="T extends string">
// Parts of one page, one shown at a time. Arrow keys move between the tabs. Each part is a slot named after its tab.
import { useId } from 'vue'
const props = defineProps<{ label: string; tabs: readonly { id: T; label: string; count?: number }[] }>()
const model = defineModel<T>()
const base = useId()
function move(e: KeyboardEvent, by: number) {
  const i = props.tabs.findIndex((t) => t.id === model.value)
  const next = props.tabs[(i + by + props.tabs.length) % props.tabs.length]!
  model.value = next.id
  ;((e.currentTarget as HTMLElement).parentElement?.querySelector(`#${CSS.escape(`${base}-${next.id}`)}`) as HTMLElement | null)?.focus()
}
</script>

<template>
  <div class="ui-tabs">
    <div role="tablist" :aria-label="label">
      <button
        v-for="t in tabs" :id="`${base}-${t.id}`" :key="t.id" type="button" role="tab" :aria-selected="model === t.id" :aria-controls="`${base}-${t.id}-panel`" :tabindex="model === t.id ? 0 : -1"
        @click="model = t.id" @keydown.right.prevent="move($event, 1)" @keydown.left.prevent="move($event, -1)"
      >{{ t.label }}<span v-if="t.count !== undefined" class="count"> {{ t.count }}</span></button>
    </div>
    <template v-for="t in tabs" :key="t.id">
      <div v-if="model === t.id" :id="`${base}-${t.id}-panel`" role="tabpanel" :aria-labelledby="`${base}-${t.id}`"><slot :name="t.id" /></div>
    </template>
  </div>
</template>
