<script setup lang="ts">
// A label, the control, a hint and what is wrong with it, tied together for screen readers.
// The control goes in the slot and takes the slot's id, describedby and invalid.
import { computed, useId } from 'vue'
const props = defineProps<{ label: string; hint?: string; error?: string; optional?: boolean }>()
const id = useId()
const describedby = computed(() => [props.hint ? `${id}-hint` : '', props.error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined)
</script>

<template>
  <div class="ui-field">
    <label :for="id">{{ label }}<span v-if="optional" class="ui-optional">optional</span></label>
    <slot :id="id" :describedby="describedby" :invalid="error ? true : undefined" />
    <span v-if="hint" :id="`${id}-hint`" class="ui-hint">{{ hint }}</span>
    <span v-if="error" :id="`${id}-error`" class="ui-error" role="alert">{{ error }}</span>
  </div>
</template>
