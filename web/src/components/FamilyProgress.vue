<script setup lang="ts">
// A parent's own youth, each with how they are getting on: the top award, the stages nearest done, the counts.
import { computed, onMounted, ref } from 'vue'
import type { Home, MemberProgress } from 'shared'
import { api } from '../api'
import { UiCard, UiMeter, UiTag } from '../ui'

const props = defineProps<{ children: Home['children'] }>()
const progress = ref(new Map<number, MemberProgress | null>())
onMounted(async () => {
  const all = await Promise.all(props.children.map((c) => api.progress(c.memberId).catch(() => null)))
  progress.value = new Map(props.children.map((c, i) => [c.memberId, all[i] ?? null]))
})
const mixed = computed(() => new Set(props.children.map((c) => c.sectionKey)).size > 1)
const cards = computed(() => props.children.map((c) => {
  const p = progress.value.get(c.memberId) ?? null
  const counts = p ? [
    [p.stages, 'outdoor skill stage', 'outdoor skill stages'], [p.nights, 'night at camp', 'nights at camp'], [p.hikes, 'hike', 'hikes'], [p.serviceHours, 'service hour', 'service hours'],
  ].filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`) : []
  const close = (p?.oas ?? []).flatMap((s) => (s.next && s.next.done && s.next.done < s.next.total ? [{ skill: s.skill.replace(/ Skills$/, ''), ...s.next }] : []))
    .sort((a, b) => b.done / b.total - a.done / a.total).slice(0, 2)
  const top = p?.top ?? null
  return { ...c, loaded: progress.value.has(c.memberId), counts, close, top, steps: top ? top.steps.filter((s) => s.done).length : 0, empty: !!p && !top && !counts.length && !close.length && !p.badges.length }
}))
</script>

<template>
  <section class="task" aria-label="Badges and progress">
    <h2>Badges and progress</h2>
    <div class="family-progress">
      <UiCard v-for="c in cards" :key="c.memberId" :data-section="c.sectionKey">
        <div class="child-head"><strong>{{ c.firstName }}</strong><UiTag v-if="mixed" tone="section">{{ c.section }}</UiTag></div>
        <template v-if="c.loaded">
          <RouterLink v-if="c.top" :to="`/members/${c.memberId}/badges/${c.top.badgeId}`" class="child-row">
            <img v-if="c.top.hasImage" :src="`/api/badges/${c.top.badgeId}/image`" alt="" width="40" height="40" loading="lazy" />
            <span class="grow">
              <span>{{ c.top.name }}</span>
              <small v-if="c.top.awardedAt || c.top.complete" class="quiet">{{ c.top.awardedAt ? 'Awarded' : 'Complete: ready to be awarded' }}</small>
              <UiMeter v-else :done="c.steps" :total="c.top.steps.length" />
            </span>
          </RouterLink>
          <RouterLink v-for="b in c.close" :key="b.badgeId" :to="`/members/${c.memberId}/badges/${b.badgeId}`" class="child-row">
            <img :src="`/api/badges/${b.badgeId}/image`" alt="" width="40" height="40" loading="lazy" />
            <span class="grow"><span>{{ b.skill }} {{ b.stage }}</span><UiMeter :done="b.done" :total="b.total" /></span>
          </RouterLink>
          <p v-if="c.counts.length" class="quiet counts">{{ c.counts.join(' · ') }}</p>
          <p v-if="c.empty" class="quiet counts">Nothing recorded yet.</p>
          <RouterLink :to="`/members/${c.memberId}`" class="all">All of {{ c.firstName }}’s badges</RouterLink>
        </template>
      </UiCard>
    </div>
  </section>
</template>

<style scoped>
.family-progress { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr)); gap: var(--space-3); align-items: start; }
.family-progress > * { min-width: 0; min-height: 6rem; }
.child-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); font-size: 1.05rem; margin-bottom: var(--space-2); }
.child-head strong { overflow-wrap: anywhere; }
.child-row { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) 0; min-height: 44px; border-top: 1px solid var(--line); text-decoration: none; color: var(--text); }
.child-row .grow { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.child-row img { flex: none; }
.counts { margin: var(--space-2) 0; border-top: 1px solid var(--line); padding-top: var(--space-2); }
.all { display: inline-flex; align-items: center; min-height: 44px; }
</style>
