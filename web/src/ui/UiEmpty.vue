<script setup lang="ts">
// What a list says when there is nothing in it: what would be here, and the way to add the first one.
defineProps<{ title: string }>()
</script>

<template>
  <div class="ui-empty"><strong>{{ title }}</strong><slot /><div><slot name="action" /></div></div>
</template>
