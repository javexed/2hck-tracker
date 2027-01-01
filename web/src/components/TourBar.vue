<script setup lang="ts">
// The tour being taken, over whatever page it has led to: what to do at this stop, and on to the next.
import { computed, ref, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import { problemText, VIEW_AS } from '../api'
import { useSession } from '../stores/session'
import { TOURS, openStep, setTour, touring } from '../lib/trysteps'
import { UiButton, toast } from '../ui'

const session = useSession()
const router = useRouter()
const tour = computed(() => TOURS.find((t) => t.id === touring.id))
const stop = computed(() => tour.value?.stops[touring.at])
const last = computed(() => !!tour.value && touring.at === tour.value.stops.length - 1)
const busy = ref(false)
const small = ref(false)
// Room at the foot of the page, so the card never hides its last lines.
watchEffect(() => document.body.classList.toggle('touring', !!stop.value && !small.value))

async function to(at: number) {
  const s = tour.value?.stops[at]
  if (!s || busy.value) return
  busy.value = true
  try { await openStep(s, session, router); setTour(touring.id, at); small.value = false } catch (e) { toast(problemText(e)) }
  busy.value = false
}
/** Back to the list, as yourself. */
async function end() {
  if (busy.value) return
  busy.value = true
  setTour('')
  localStorage.removeItem(VIEW_AS)
  try { await session.load() } catch { /* the page says so itself */ }
  await router.push('/try')
  busy.value = false
}
</script>

<template>
  <aside v-if="tour && stop" class="tour-bar no-print" :class="{ small }" aria-label="Tour">
    <div class="top">
      <span class="count">{{ tour.title }} · {{ touring.at + 1 }} of {{ tour.stops.length }}</span>
      <button type="button" class="fold" :aria-expanded="!small" :aria-label="small ? 'Show the tour' : 'Hide the tour'" @click="small = !small">{{ small ? 'Show' : 'Hide' }}</button>
    </div>
    <template v-if="!small">
      <div class="title"><strong>{{ stop.title }}</strong> <span v-if="stop.as" class="as-tag" :data-as="stop.as">As {{ stop.as }}</span></div>
      <p>{{ stop.how }}</p>
      <div class="dots" aria-hidden="true"><span v-for="(_, i) in tour.stops" :key="i" :class="{ on: i === touring.at, done: i < touring.at }" /></div>
      <div class="acts">
        <UiButton variant="link" :disabled="busy" @click="end">End the tour</UiButton>
        <span class="grow" />
        <UiButton v-if="touring.at > 0" variant="soft" :disabled="busy" @click="to(touring.at - 1)">Back</UiButton>
        <UiButton v-if="!last" :busy="busy" @click="to(touring.at + 1)">Next</UiButton>
        <UiButton v-else :busy="busy" @click="end">Finish</UiButton>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.tour-bar { position: fixed; z-index: 19; left: 50%; transform: translateX(-50%); bottom: calc(3.75rem + env(safe-area-inset-bottom)); width: min(30rem, calc(100vw - 1.5rem)); border: 1px solid var(--line); border-top: 4px solid var(--accent); border-radius: var(--radius); background: var(--card); box-shadow: 0 4px 18px rgb(0 0 0 / 0.22); padding: var(--space-2) var(--space-3) var(--space-3); }
.tour-bar.small { padding-bottom: var(--space-2); }
.top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.count { font-size: 0.8rem; color: var(--quiet); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fold { border: 0; background: none; color: var(--accent); font: inherit; font-size: 0.85rem; cursor: pointer; padding: var(--space-1) 0 var(--space-1) var(--space-2); min-height: 2rem; }
.title { margin-top: var(--space-1); }
p { margin: var(--space-1) 0 var(--space-2); }
.dots { display: flex; gap: 6px; margin-bottom: var(--space-2); }
.dots span { width: 1.5rem; height: 4px; border-radius: 2px; background: var(--line); }
.dots span.done { background: color-mix(in srgb, var(--accent) 45%, var(--line)); }
.dots span.on { background: var(--accent); }
.acts { display: flex; align-items: center; gap: var(--space-2); }
.grow { flex: 1; }
</style>
