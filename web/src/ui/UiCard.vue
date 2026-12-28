<script setup lang="ts">
// One thing in a list of things: an event, a task, a person. With "to" the whole card is the link.
defineProps<{ title?: string; meta?: string; to?: string; plain?: boolean }>()
</script>

<template>
  <component :is="to ? 'RouterLink' : 'article'" :to="to" class="ui-card" :class="{ plain }">
    <div v-if="title" class="ui-card-title">{{ title }}</div>
    <div v-if="meta" class="ui-card-meta">{{ meta }}</div>
    <slot />
  </component>
</template>
