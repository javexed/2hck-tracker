<script setup lang="ts">
// The top of every page: where you came from, the page's name, and its actions (one main one).
// Slots: icon (a picture before the name), tags (beside the name), under (a line below it), and the actions.
defineProps<{ title: string; back?: { to: string; label: string } }>()
</script>

<template>
  <RouterLink v-if="back" :to="back.to" class="ui-back">← {{ back.label }}</RouterLink>
  <div class="ui-heading">
    <div class="ui-heading-title"><slot name="icon" /><div><h1>{{ title }} <slot name="tags" /></h1><slot name="under" /></div></div>
    <div class="ui-heading-actions"><slot /></div>
  </div>
</template>
