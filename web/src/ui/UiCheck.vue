<script setup lang="ts">
// A tick box with its words beside it: the whole line can be tapped.
const model = defineModel<boolean>()
</script>

<template>
  <label class="ui-check"><input v-model="model" type="checkbox" /><span><slot /></span></label>
</template>
