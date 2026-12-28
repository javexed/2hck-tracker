<script setup lang="ts">
// Shows the question ask() was given. One of these, in App.vue.
import { computed } from 'vue'
import { asking } from './confirm'
import UiDialog from './UiDialog.vue'
import UiButton from './UiButton.vue'
const open = computed({ get: () => !!asking.question, set: (on) => { if (!on) asking.answer?.(false) } })
</script>

<template>
  <UiDialog v-model:open="open" :title="asking.question?.title ?? ''">
    <p v-if="asking.question?.body">{{ asking.question.body }}</p>
    <template #actions>
      <UiButton variant="soft" @click="asking.answer?.(false)">{{ asking.question?.no ?? 'Cancel' }}</UiButton>
      <UiButton :variant="asking.question?.danger ? 'danger' : 'primary'" @click="asking.answer?.(true)">{{ asking.question?.yes ?? 'Yes' }}</UiButton>
    </template>
  </UiDialog>
</template>
