<script setup lang="ts" generic="T extends string | number | null">
// A labelled list to pick one from. For two to four choices that fit on a line, use UiSegmented instead.
import UiField from './UiField.vue'
defineOptions({ inheritAttrs: false })
defineProps<{ label: string; options: readonly { value: T; label: string }[]; hint?: string; error?: string; optional?: boolean }>()
const model = defineModel<T>()
</script>

<template>
  <UiField v-slot="f" :label="label" :hint="hint" :error="error" :optional="optional">
    <select :id="f.id" v-model="model" class="ui-input" :aria-describedby="f.describedby" :aria-invalid="f.invalid" v-bind="$attrs">
      <option v-for="o in options" :key="String(o.value)" :value="o.value">{{ o.label }}</option>
    </select>
  </UiField>
</template>
