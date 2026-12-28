<script setup lang="ts">
// Something the person should read before going on. A problem is announced to screen readers at once.
defineProps<{ tone?: 'info' | 'ok' | 'warn' | 'problem'; title?: string }>()
</script>

<template>
  <div class="ui-notice" :class="tone" :role="tone === 'problem' ? 'alert' : 'status'">
    <div><strong v-if="title">{{ title }}</strong><slot /></div>
    <slot name="action" />
  </div>
</template>
