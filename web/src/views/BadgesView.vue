<script setup lang="ts">
import { UiButton, UiEmpty, UiNotice, UiPageHeading } from '../ui'
import { computed, onMounted, ref } from 'vue'
import type { BadgeSummary, MemberProgress } from 'shared'
import { staff } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'

const badges = ref<BadgeSummary[]>([])
const problem = ref('')
const search = ref('')
// A scout sees their own stages on the list: which they have, which they are on.
const session = useSession()
const mine = ref<{ memberId: number; progress: MemberProgress } | null>(null)
onMounted(async () => {
  if (session.me?.role !== 'youth') return
  const me = (await api.members().catch(() => []))[0]
  const progress = me && (await api.progress(me.id).catch(() => null))
  if (me && progress) mine.value = { memberId: me.id, progress }
})
const at = (skill: string) => mine.value?.progress.oas.find((s) => s.skill === skill) ?? null
const to = (b: BadgeSummary) => (mine.value ? `/members/${mine.value.memberId}/badges/${b.id}` : `/badges/${b.id}`)
onMounted(async () => {
  try {
    badges.value = await api.badges()
  } catch (e) {
    problem.value = problemText(e)
  }
})

const GROUPS: { title: string; has: (b: BadgeSummary) => boolean }[] = [
  { title: 'Progression', has: (b) => b.type === 'Progression' },
  { title: 'Personal Achievement', has: (b) => b.type === 'Personal' },
  { title: 'Awards', has: (b) => b.type === 'Award' || b.type === 'Linking' },
  { title: 'Sustainability', has: (b) => b.type === 'Sustainability' },
  { title: 'Our own badges and projects', has: (b) => b.troopMade },
  { title: 'Permits and strips', has: (b) => b.type === 'Permit' || b.type === 'Strip' },
  { title: 'Seasonal', has: (b) => b.type === 'Seasonal' },
  { title: 'Leader training', has: (b) => b.type === 'Other' },
]
const q = computed(() => search.value.trim().toLowerCase())
const matches = (b: BadgeSummary) => !q.value || b.name.toLowerCase().includes(q.value)
const oas = computed(() => {
  const skills = new Map<string, BadgeSummary[]>()
  for (const b of badges.value) if (b.oasSkill && (matches(b) || b.oasSkill.toLowerCase().includes(q.value))) skills.set(b.oasSkill, [...(skills.get(b.oasSkill) ?? []), b])
  return [...skills].sort(([a], [b]) => a.localeCompare(b)).map(([skill, stages]) => ({ skill, stages: stages.sort((a, b) => a.oasStage! - b.oasStage!) }))
})
const groups = computed(() => GROUPS.map((g) => ({ title: g.title, badges: badges.value.filter((b) => !b.oasSkill && g.has(b) && matches(b)) })).filter((g) => g.badges.length))
</script>

<template>
  <UiPageHeading title="Badges"><UiButton v-if="staff(session.me?.role) && session.may('badges')" to="/badges/new">Add a {{ session.words.unit }} badge</UiButton></UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <div class="row tools"><input v-model="search" type="search" placeholder="Search" aria-label="Search" /></div>

  <section v-if="oas.length" aria-label="Outdoor Adventure Skills">
    <h2>Outdoor Adventure Skills</h2>
    <p v-if="mine" class="quiet legend"><span class="stage have" aria-hidden="true">✓</span> you have it <span class="stage now" aria-hidden="true">4</span> you are working on it</p>
    <div class="oas">
      <div v-for="s in oas" :key="s.skill" class="oas-row">
        <span class="oas-skill">{{ s.skill.replace(/ Skills$/, '') }}</span>
        <RouterLink v-for="b in s.stages" :key="b.id" :to="to(b)" class="stage" :class="{ have: mine && b.oasStage! <= (at(s.skill)?.stage ?? 0), now: mine && at(s.skill)?.next?.stage === b.oasStage }"
          :title="b.name" :aria-label="`${b.name}${mine && b.oasStage! <= (at(s.skill)?.stage ?? 0) ? ', you have it' : mine && at(s.skill)?.next?.stage === b.oasStage ? ', you are working on it' : ''}`">{{ b.oasStage }}</RouterLink>
      </div>
    </div>
  </section>

  <section v-for="g in groups" :key="g.title" :aria-label="g.title">
    <h2>{{ g.title }}</h2>
    <div class="badge-grid">
      <RouterLink v-for="b in g.badges" :key="b.id" :to="to(b)" class="badge-tile">
        <img v-if="b.hasImage" :src="`/api/badges/${b.id}/image`" alt="" width="48" height="48" loading="lazy" />
        <span v-else class="no-image" aria-hidden="true"></span>
        <span>{{ b.shortName }}</span>
      </RouterLink>
    </div>
  </section>
  <UiEmpty v-if="badges.length && !oas.length && !groups.length" title="No badge by that name">Try fewer letters.</UiEmpty>
</template>
