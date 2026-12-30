<script setup lang="ts">
// How far along something is: 4 of 9 done.
import { computed } from 'vue'
const props = defineProps<{ done: number; total: number; label?: string }>()
const percent = computed(() => (props.total > 0 ? Math.min(100, Math.round((props.done / props.total) * 100)) : 0))
</script>

<template>
  <span class="ui-meter" :class="{ done: total > 0 && done >= total }" role="img" :aria-label="`${label ? `${label}: ` : ''}${done} of ${total}`">
    <span v-if="label">{{ label }}</span>
    <span class="ui-meter-track"><i :style="{ width: `${percent}%` }"></i></span>
    <small>{{ done }} of {{ total }}<template v-if="done < total"> · {{ total - done }} to go</template></small>
  </span>
</template>
