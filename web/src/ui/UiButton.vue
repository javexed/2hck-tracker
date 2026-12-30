<script setup lang="ts">
// The one button. A page has one main action (primary); the rest are soft or links. With "to" it is a link that looks like a button.
withDefaults(defineProps<{ variant?: 'primary' | 'soft' | 'danger' | 'link'; to?: string; type?: 'button' | 'submit'; busy?: boolean; disabled?: boolean }>(), { variant: 'primary', type: 'button' })
</script>

<template>
  <RouterLink v-if="to" :to="to" class="ui-button" :class="variant"><slot /></RouterLink>
  <button v-else :type="type" class="ui-button" :class="variant" :disabled="disabled || busy" :aria-busy="busy || undefined">
    <span v-if="busy" class="ui-spinner" aria-hidden="true"></span><slot />
  </button>
</template>
