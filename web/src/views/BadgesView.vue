<script setup lang="ts">
import { UiButton, UiEmpty, UiNotice, UiPageHeading, UiSegmented, toast } from '../ui'
import { computed, onMounted, ref } from 'vue'
import type { BadgeSummary, MemberProgress } from 'shared'
import { staff } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'

const badges = ref<BadgeSummary[]>([])
const problem = ref('')
const search = ref('')
// A scout sees their own stages on the list: which they have, which they are on. A parent sees a child's, and chooses which child.
const session = useSession()
const whose = ref<{ memberId: number; firstName: string; progress: MemberProgress }[]>([])
const chosen = ref(0)
const mine = computed(() => whose.value.find((w) => w.memberId === chosen.value) ?? null)
const youth = computed(() => session.me?.role === 'youth')
onMounted(async () => {
  if (!youth.value && session.me?.role !== 'parent') return
  const family = (await api.members().catch(() => [])).filter((m) => m.kind === 'youth' && m.status === 'active').sort((a, b) => a.firstName.localeCompare(b.firstName)).slice(0, youth.value ? 1 : 8)
  const all = await Promise.all(family.map((m) => api.progress(m.id).catch(() => null)))
  whose.value = family.flatMap((m, i) => (all[i] ? [{ memberId: m.id, firstName: m.firstName, progress: all[i]! }] : []))
  chosen.value = whose.value[0]?.memberId ?? 0
})
const has = computed(() => (youth.value ? 'you have it' : `${mine.value?.firstName} has it`))
const on = computed(() => (youth.value ? 'you are working on it' : `${mine.value?.firstName} is working on it`))
const at = (skill: string) => mine.value?.progress.oas.find((s) => s.skill === skill) ?? null
const to = (b: BadgeSummary) => (mine.value ? `/members/${mine.value.memberId}/badges/${b.id}` : `/badges/${b.id}`)
// Choosing which badges this section's list shows: for those who sign off badges.
const chooses = computed(() => staff(session.me?.role) && session.may('badges'))
const choosing = ref(false)
const hidden = ref<BadgeSummary[]>([])
async function load() {
  try {
    ;[badges.value, hidden.value] = await Promise.all([api.badges(), chooses.value ? api.hiddenBadges() : Promise.resolve([])])
  } catch (e) {
    problem.value = problemText(e)
  }
}
onMounted(load)
async function hide(list: BadgeSummary[], hide: boolean, what: string) {
  if (!list.length) return
  try { await api.hideBadges(list.map((b) => b.id), hide); await load(); toast(hide ? `${what} hidden from the ${session.words.unit}'s list.` : `${what} shown again.`) } catch (e) { problem.value = problemText(e) }
}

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
  <UiPageHeading title="Badges">
    <UiButton v-if="chooses" variant="soft" @click="choosing = !choosing">{{ choosing ? 'Done' : 'Choose what is listed' }}</UiButton>
    <UiButton v-if="chooses && !choosing" to="/badges/new">Add a {{ session.words.unit }} badge</UiButton>
  </UiPageHeading>
  <UiNotice v-if="choosing" tone="info">Hide what the {{ session.words.unit }} does not work on. It only changes this list: what anyone already holds stays on their record.</UiNotice>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <UiSegmented v-if="whose.length > 1" v-model="chosen" label="Whose badges" :options="whose.map((w) => ({ value: w.memberId, label: w.firstName }))" class="whose" />
  <div class="row tools"><input class="ui-input" v-model="search" type="search" placeholder="Search" aria-label="Search" /></div>

  <section v-if="oas.length" aria-label="Outdoor Adventure Skills">
    <h2>Outdoor Adventure Skills <UiButton v-if="choosing" variant="link" @click="hide(oas.flatMap((s) => s.stages), true, 'Outdoor Adventure Skills')">Hide all</UiButton></h2>
    <p v-if="mine" class="quiet legend"><span class="stage have" aria-hidden="true">✓</span> {{ has }} <span class="stage now" aria-hidden="true">4</span> {{ on }}</p>
    <div class="oas">
      <div v-for="s in oas" :key="s.skill" class="oas-row">
        <span class="oas-skill">{{ s.skill.replace(/ Skills$/, '') }}</span>
        <RouterLink v-for="b in s.stages" :key="b.id" :to="to(b)" class="stage" :class="{ have: mine && b.oasStage! <= (at(s.skill)?.stage ?? 0), now: mine && at(s.skill)?.next?.stage === b.oasStage }"
          :title="b.name" :aria-label="`${b.name}${mine && b.oasStage! <= (at(s.skill)?.stage ?? 0) ? `, ${has}` : mine && at(s.skill)?.next?.stage === b.oasStage ? `, ${on}` : ''}`">{{ b.oasStage }}</RouterLink>
      </div>
    </div>
  </section>

  <section v-for="g in groups" :key="g.title" :aria-label="g.title">
    <h2>{{ g.title }} <UiButton v-if="choosing" variant="link" @click="hide(g.badges, true, g.title)">Hide all {{ g.badges.length }}</UiButton></h2>
    <div class="badge-grid">
      <component :is="choosing ? 'div' : 'RouterLink'" v-for="b in g.badges" :key="b.id" :to="choosing ? undefined : to(b)" class="badge-tile">
        <img v-if="b.hasImage" :src="`/api/badges/${b.id}/image`" alt="" width="48" height="48" loading="lazy" />
        <span v-else class="no-image" aria-hidden="true"></span>
        <span>{{ b.shortName }}</span>
        <UiButton v-if="choosing" variant="link" :aria-label="`Hide ${b.name}`" @click="hide([b], true, b.shortName)">Hide</UiButton>
      </component>
    </div>
  </section>
  <section v-if="choosing && hidden.length" aria-label="Hidden">
    <h2>Hidden from the {{ session.words.unit }}'s list <span class="count">{{ hidden.length }}</span> <UiButton variant="link" @click="hide(hidden, false, 'Everything')">Show all</UiButton></h2>
    <div class="badge-grid">
      <div v-for="b in hidden" :key="b.id" class="badge-tile hidden-badge">
        <img v-if="b.hasImage" :src="`/api/badges/${b.id}/image`" alt="" width="48" height="48" loading="lazy" />
        <span v-else class="no-image" aria-hidden="true"></span>
        <span>{{ b.shortName }}</span>
        <UiButton variant="link" :aria-label="`Show ${b.name}`" @click="hide([b], false, b.shortName)">Show</UiButton>
      </div>
    </div>
  </section>
  <UiEmpty v-if="badges.length && !oas.length && !groups.length" title="No badge by that name">Try fewer letters.</UiEmpty>
</template>

<style scoped>
.badge-tile:has(.ui-button) { flex-wrap: wrap; min-width: 0; }
.badge-tile:has(.ui-button) > span:not(.no-image) { flex: 1 1 3rem; min-width: 0; overflow-wrap: anywhere; }
.badge-tile .ui-button { flex: 1 0 100%; justify-content: flex-start; }
</style>
