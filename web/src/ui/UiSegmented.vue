<script setup lang="ts" generic="T extends string | number | boolean">
// Two to four choices side by side, one of them on: Month / List, Going / Maybe / Not going.
import { useId } from 'vue'
defineProps<{ label: string; options: readonly { value: T; label: string }[] }>()
const model = defineModel<T>()
const name = useId()
</script>

<template>
  <div class="ui-segmented" role="radiogroup" :aria-label="label">
    <label v-for="o in options" :key="String(o.value)" :class="{ on: model === o.value }"><input v-model="model" type="radio" :name="name" :value="o.value" />{{ o.label }}</label>
  </div>
</template>
