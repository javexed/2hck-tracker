<script setup lang="ts">
import { UiButton, UiNotice, UiPageHeading, UiTag } from '../ui'
import { onMounted, ref } from 'vue'
import type { BadgeDetail } from 'shared'
import { api, problemText } from '../api'
import { markup } from '../lib/markup'

const props = defineProps<{ id: string }>()
const badge = ref<BadgeDetail | null>(null)
const problem = ref('')
onMounted(async () => {
  try {
    badge.value = await api.badge(props.id)
  } catch (e) {
    problem.value = problemText(e)
  }
})

/** Sub-requirements (A1a) sit under their requirement (A1); headings (A) stand alone. */
const depth = (code: string) => (/^[A-Z]?\d+[a-z]$/.test(code) ? 1 : 0)
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="badge">
    <UiPageHeading :title="badge.name" :back="{ to: '/badges', label: 'Badges' }">
      <template #icon><img v-if="badge.hasImage" :src="`/api/badges/${badge.id}/image`" alt="" width="72" height="72" /></template>
      <template #tags><UiTag v-if="badge.retired">No longer used</UiTag></template>
      <UiButton v-if="badge.mayEdit" variant="soft" :to="`/badges/${badge.id}/edit`">Change</UiButton>
    </UiPageHeading>
    <div v-if="badge.purpose" class="prose" v-html="markup(badge.purpose)" />
    <ol class="requirements">
      <li v-for="r in badge.requirements" :key="r.id" :class="{ heading: !r.counts, sub: depth(r.code) }">
        <span class="code">{{ r.code }}</span>
        <div class="req-body">
          <div class="prose" v-html="markup(r.text)" />
          <details v-if="r.detail">
            <summary>Guidance</summary>
            <div class="prose" v-html="markup(r.detail)" />
          </details>
        </div>
      </li>
    </ol>
    <details v-if="badge.resources" class="resources">
      <summary>Resources</summary>
      <div class="prose" v-html="markup(badge.resources)" />
    </details>
  </template>
</template>
