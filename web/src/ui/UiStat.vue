<script setup lang="ts">
// A number worth a glance, with what it counts. Put several in a <div class="ui-stats">.
defineProps<{ value: string | number; label: string }>()
</script>

<template><div class="ui-stat"><strong>{{ value }}</strong>{{ label }}</div></template>
