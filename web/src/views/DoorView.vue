<script setup lang="ts">
// Sign in and out: one event's roll on a page of its own, for the Scouter at the door. It can be opened
// at any time (before, during, or afterwards to put a time right), keeps the screen awake, and carries on
// with no signal once it is open.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { RollEvent } from 'shared'
import { api, problemText } from '../api'
import { door, waitingFor } from '../lib/doorQueue'
import RollBoard from '../components/RollBoard.vue'
import { UiNotice, UiPageHeading, UiStat } from '../ui'

const props = defineProps<{ id: number }>()
const e = ref<RollEvent | null>(null)
const problem = ref('')
const leaving = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
async function refresh() {
  if (waitingFor(props.id)) return
  try { const next = await api.door(props.id); if (!waitingFor(props.id)) e.value = next; problem.value = '' }
  catch (err) { if (!e.value) problem.value = problemText(err) }
}
// The screen stays on while the page is in front.
let lock: { release: () => Promise<void> } | null = null
const awake = async () => { try { lock = (await (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen')) ?? null } catch { /* not every browser allows it */ } }
const seen = () => { if (document.visibilityState === 'visible') { void awake(); void refresh() } }
onMounted(() => { void refresh(); void awake(); timer = setInterval(refresh, 15000); document.addEventListener('visibilitychange', seen) })
onBeforeUnmount(() => { clearInterval(timer); document.removeEventListener('visibilitychange', seen); void lock?.release() })

const everyone = computed(() => e.value?.groups.flatMap((g) => g.people) ?? [])
const signedIn = computed(() => everyone.value.filter((p) => p.here).length)
const gone = computed(() => everyone.value.filter((p) => p.here && p.leftAt).length)
const when = computed(() => e.value ? new Date(e.value.startsAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
</script>

<template>
  <UiPageHeading title="Sign in and out" :back="{ to: `/events/${id}`, label: e?.title ?? 'Event' }">
    <template v-if="e" #under>{{ e.title }} · {{ when }}</template>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="e">
    <div class="ui-stats" aria-live="polite">
      <UiStat :value="signedIn" label="signed in" />
      <UiStat :value="signedIn - gone" label="still here" />
      <UiStat :value="gone" label="gone home" />
    </div>
    <UiNotice v-if="leaving && signedIn && signedIn === gone && !door.waiting.length" tone="ok">Everyone who came has been signed out.</UiNotice>
    <RollBoard v-model:leaving="leaving" :event="e" search />
  </template>
</template>

