<script setup lang="ts">
// Things to try on the demo: tours that walk through a whole story, and single steps by topic.
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { problemText } from '../api'
import { useSession } from '../stores/session'
import { GROUPS, TOURS, openStep, seenAs, setTour, type As, type Step, type Tour } from '../lib/trysteps'
import { UiButton, UiNotice, UiPageHeading, UiSegmented, toast } from '../ui'

const session = useSession()
const router = useRouter()
const problem = ref('')
const busy = ref('')
const WHO: { value: As | ''; label: string }[] = [{ value: '', label: 'Everyone' }, { value: 'Parent', label: 'Parent' }, { value: 'Youth', label: 'Youth' }, { value: 'Scouter', label: 'Scouter' }, { value: 'Senior Scouter', label: 'Senior Scouter' }]
const who = ref<As | ''>('')
/** The groups with only the steps of the person chosen. "Start here" repeats steps listed further down, so it is left out of a filtered list. */
const groups = computed(() => (who.value ? GROUPS.slice(1) : GROUPS).map((g) => ({ ...g, steps: g.steps.filter((s) => !who.value || s.as === who.value) })).filter((g) => g.steps.length))
const tours = computed(() => TOURS.filter((t) => !who.value || t.stops.some((s) => s.as === who.value)))
const people = (t: Tour) => [...new Set(t.stops.map((s) => s.as).filter((a): a is As => !!a))]

async function go(s: Step) {
  busy.value = s.key; problem.value = ''
  try {
    setTour('')
    await openStep(s, session, router)
    toast(s.as ? `You are now seeing the pages as ${seenAs(s.as)}.` : 'Ready.')
  } catch (e) { problem.value = problemText(e) }
  busy.value = ''
}
async function take(t: Tour) {
  busy.value = t.id; problem.value = ''
  try {
    // A tour starts from the demo as it began, so its first stop is as the tour tells it.
    await session.resetDemo()
    await openStep(t.stops[0]!, session, router)
    setTour(t.id)
  } catch (e) { problem.value = problemText(e) }
  busy.value = ''
}
</script>

<template>
  <UiPageHeading title="Try it" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <p class="quiet">Each button sets up what is needed, shows you the pages as the right person, and takes you there. Everything is made up, and nothing is sent to anyone. To be yourself again, choose “Myself” in the switcher at the bottom.</p>
  <UiSegmented v-model="who" label="Show what to try as" :options="WHO" />

  <section v-if="tours.length" aria-label="Tours">
    <h2>Tours</h2>
    <p class="quiet">A tour walks you through one story, a stop at a time, changing who you are as it goes. It first puts the demo back as it started.</p>
    <div class="tours">
      <div v-for="t in tours" :key="t.id" class="tour">
        <strong>{{ t.title }}</strong>
        <p class="does">{{ t.about }}</p>
        <p class="cast"><span v-for="a in people(t)" :key="a" class="as-tag" :data-as="a">{{ a }}</span> <span class="quiet">{{ t.stops.length }} stops</span></p>
        <UiButton :busy="busy === t.id" :disabled="!!busy && busy !== t.id" :aria-label="`Start the tour: ${t.title}`" @click="take(t)">Start the tour</UiButton>
      </div>
    </div>
  </section>

  <section v-for="g in groups" :key="g.title" :aria-label="g.title">
    <h2>{{ g.title }}</h2>
    <div v-for="s in g.steps" :key="s.key" class="step">
      <div class="what">
        <div><strong>{{ s.title }}</strong> <span v-if="s.as" class="as-tag" :data-as="s.as">As {{ s.as }}</span></div>
        <p class="does">{{ s.how }}</p>
      </div>
      <UiButton :busy="busy === s.key" :disabled="!!busy && busy !== s.key" :aria-label="`Try it: ${s.title}`" @click="go(s)">Try it</UiButton>
    </div>
  </section>
</template>

<style scoped>
.step { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-3); margin-bottom: var(--space-2); background: var(--card); }
.what { min-width: 0; }
.does { margin: var(--space-1) 0 0; color: var(--quiet); }
.step :deep(.ui-button) { flex: none; white-space: nowrap; }
.tours { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: var(--space-3); }
.tour { display: flex; flex-direction: column; gap: var(--space-1); border: 1px solid var(--line); border-top: 4px solid var(--accent); border-radius: var(--radius); padding: var(--space-3); background: var(--card); }
.tour .does { flex: 1; }
.cast { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); margin: var(--space-1) 0 var(--space-2); }
.tour :deep(.ui-button) { align-self: flex-start; }
</style>
