<script setup lang="ts">
// A labelled box to type in: text, a number, a date, an email address.
import UiField from './UiField.vue'
defineOptions({ inheritAttrs: false })
defineProps<{ label: string; hint?: string; error?: string; optional?: boolean; type?: string }>()
const model = defineModel<string | number | null>()
</script>

<template>
  <UiField v-slot="f" :label="label" :hint="hint" :error="error" :optional="optional">
    <input :id="f.id" v-model="model" class="ui-input" :type="type ?? 'text'" :aria-describedby="f.describedby" :aria-invalid="f.invalid" :required="!optional" v-bind="$attrs" />
  </UiField>
</template>
