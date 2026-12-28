<script setup lang="ts">
// A question or a short form over the page. Escape and a tap outside close it; focus goes back where it was.
import { ref, watch } from 'vue'
defineProps<{ title: string }>()
const open = defineModel<boolean>('open', { default: false })
const el = ref<HTMLDialogElement | null>(null)
watch([open, el], () => {
  if (!el.value) return
  if (open.value && !el.value.open) el.value.showModal()
  else if (!open.value && el.value.open) el.value.close()
}, { flush: 'post' })
</script>

<template>
  <dialog ref="el" class="ui-dialog" :aria-label="title" @close="open = false" @click.self="open = false">
    <div class="ui-dialog-body">
      <h2>{{ title }}</h2>
      <slot />
      <div class="ui-dialog-actions"><slot name="actions" /></div>
    </div>
  </dialog>
</template>
