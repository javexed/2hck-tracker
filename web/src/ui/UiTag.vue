<script setup lang="ts">
// A word or two beside a title: Tentative, Leaders only, Past due. "section" wears the section's colour (give it data-section).
defineProps<{ tone?: 'neutral' | 'ok' | 'warn' | 'problem' | 'section' }>()
</script>

<template><span class="ui-tag" :class="tone"><slot /></span></template>
