<script setup lang="ts">
// Going, Maybe or Not going: nothing is marked until an answer is given, and the
// answer given is the filled one. The same control on every page.
import type { Answer } from 'shared'

defineProps<{ answer: Answer | null; disabled?: boolean; name: string }>()
defineEmits<{ pick: [answer: Answer] }>()
const CHOICES: [Answer, string][] = [['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Not going']]
</script>

<template>
  <span class="choices" role="group" :aria-label="`${name}: going?`">
    <button v-for="[value, label] in CHOICES" :key="value" type="button" class="choice" :class="[value, { on: answer === value }]"
      :aria-pressed="answer === value" :disabled="disabled" @click="answer === value || $emit('pick', value)">
      <span v-if="answer === value" aria-hidden="true">✓ </span>{{ label }}
    </button>
  </span>
</template>
