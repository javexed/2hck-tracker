<script setup lang="ts">
// A labelled box for longer writing.
import UiField from './UiField.vue'
defineOptions({ inheritAttrs: false })
defineProps<{ label: string; hint?: string; error?: string; optional?: boolean; rows?: number }>()
const model = defineModel<string>()
</script>

<template>
  <UiField v-slot="f" :label="label" :hint="hint" :error="error" :optional="optional">
    <textarea :id="f.id" v-model="model" class="ui-input" :rows="rows ?? 4" :aria-describedby="f.describedby" :aria-invalid="f.invalid" :required="!optional" v-bind="$attrs" />
  </UiField>
</template>
