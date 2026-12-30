<script setup lang="ts">
// Small groups (patrols, lairs, lodges, teams) as a board: a card each, their youth on them, moved by dragging or with the pickers.
import { computed, onMounted, ref } from 'vue'
import type { Patrol, PatrolBoard } from 'shared'
type MemberSummary = PatrolBoard['members'][number]
import { api, problemText } from '../api'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiEmpty, UiNotice, UiPageHeading, UiTag, ask } from '../ui'

// The section's own words: a Pack has lairs of cubs.
const w = computed(() => useSession().words)
// Who may arrange is the server's to say: every leader, and the youth Troop Leader (who places youth only).
const edits = ref(false)
const leadersToo = ref(true)
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const patrols = ref<Patrol[]>([])
const members = ref<MemberSummary[]>([])
const names = ref<Record<number, string>>({})
const newName = ref('')
const problem = ref('')
const withLeaders = ref(false)
const dragging = ref<number | null>(null)
const over = ref<number | null | undefined>(undefined)

async function load() {
  const board = await api.patrolBoard()
  patrols.value = board.patrols; members.value = board.members; edits.value = board.may.edit; leadersToo.value = board.may.leaders
  names.value = Object.fromEntries(patrols.value.map((p) => [p.id, p.name]))
}
async function run(action: () => Promise<unknown>) {
  problem.value = ''
  try {
    await action()
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
}
onMounted(() => run(async () => {}))

const name = (m: MemberSummary) => `${m.firstName} ${m.lastName}`.trim()
/** Who the board is about: active youth, and active leaders when asked for (or already in a patrol). */
const people = computed(() => members.value.filter((m) => (m.kind === 'youth' || (m.kind === 'leader' && (withLeaders.value || m.patrolId !== null)))))
const inPatrol = (id: number | null) => people.value.filter((m) => m.patrolId === id)
/** Youth with no patrol, when there are patrols to be in: the thing to notice on this page. */
const loose = computed(() => (patrols.value.length ? people.value.filter((m) => m.kind === 'youth' && m.patrolId === null) : []))
/** The "no patrol" card comes first while someone is waiting in it, and last (somewhere to drop a name) otherwise. */
const cards = computed(() => (loose.value.length ? [null, ...patrols.value] : edits.value ? [...patrols.value, null] : patrols.value))
const patrolName = (id: number | null) => patrols.value.find((p) => p.id === id)?.name ?? `No ${w.value.group}`
/** Who could be added to a patrol: those without one first, then the others with where they are now. */
const addable = (id: number) => [...inPatrol(null), ...people.value.filter((m) => m.patrolId !== null && m.patrolId !== id)]

// The last move, so it can be taken back.
const last = ref<{ memberId: number; name: string; from: number | null; to: number | null } | null>(null)
const move = (memberId: number, to: number | null, undoing = false) => {
  const m = members.value.find((x) => x.id === memberId)
  if (!m || m.patrolId === to) return
  last.value = undoing ? null : { memberId, name: name(m), from: m.patrolId, to }
  m.patrolId = to // shown at once; load() confirms it
  return run(() => (to === null ? api.clearPatrol(memberId) : api.setPatrol(to, memberId)))
}
function pick(e: Event, to: number) {
  const select = e.target as HTMLSelectElement
  if (select.value) move(Number(select.value), to)
  select.value = ''
}
function drop(to: number | null) {
  if (dragging.value !== null) move(dragging.value, to)
  dragging.value = null
  over.value = undefined
}

const undo = () => last.value && move(last.value.memberId, last.value.from, true)
/** The move is shown on the patrol it touched: the one left, or the one joined from "No patrol". */
const shownOn = (id: number | null) => !!last.value && id !== null && (last.value.from ?? last.value.to) === id

const add = () => run(async () => {
  await api.addPatrol(newName.value)
  newName.value = ''
})
const rename = (p: Patrol) => names.value[p.id]?.trim() && names.value[p.id] !== p.name && run(() => api.renamePatrol(p.id, names.value[p.id]!))
const remove = async (p: Patrol) => (await ask({ title: `Remove ${p.name}?`, body: `Its members stay, without a ${w.value.group}.`, yes: 'Remove', danger: true })) && run(() => api.removePatrol(p.id))
</script>

<template>
  <UiPageHeading :title="`${cap(w.group)}s`">
    <UiCheck v-if="leadersToo" v-model="withLeaders">Show leaders</UiCheck>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <UiNotice v-if="loose.length" tone="warn">{{ loose.length }} {{ loose.length === 1 ? `${w.youth} is` : `${w.youth}s are` }} not in a {{ w.group }}: {{ loose.slice(0, 6).map(name).join(', ') }}{{ loose.length > 6 ? ` and ${loose.length - 6} more` : '' }}.</UiNotice>
  <div class="patrol-board">
    <section
      v-for="p in cards" :key="p?.id ?? 'none'" class="patrol-card" :class="{ over: over === (p?.id ?? null), none: !p, waiting: !p && loose.length }"
      :aria-label="p?.name ?? `No ${w.group}`"
      @dragover="edits && ($event.preventDefault(), (over = p?.id ?? null))" @dragleave="over = undefined" @drop.prevent="edits && drop(p?.id ?? null)"
    >
      <header>
        <input v-if="p && edits" v-model="names[p.id]" class="patrol-name" :aria-label="`Name of ${p.name}`" maxlength="60" @keydown.enter="rename(p)" @blur="rename(p)" />
        <strong v-else class="patrol-name">{{ p?.name ?? `No ${w.group}` }}</strong>
        <UiTag v-if="!p && loose.length" tone="warn">{{ loose.length }} to place</UiTag>
        <span v-else class="count">{{ inPatrol(p?.id ?? null).length }}</span>
      </header>
      <ul>
        <li
          v-for="m in inPatrol(p?.id ?? null)" :key="m.id" :draggable="edits" :class="{ dragging: dragging === m.id, leader: m.kind === 'leader' }"
          @dragstart="dragging = m.id" @dragend="dragging = null; over = undefined"
        >
          <RouterLink v-if="leadersToo" :to="`/members/${m.id}`" draggable="false">{{ name(m) }}</RouterLink>
          <span v-else>{{ name(m) }}</span>
          <span v-if="m.kind === 'leader'" class="quiet small">leader</span>
          <template v-if="edits"><button v-if="p" type="button" class="icon-button small" :aria-label="`Take ${name(m)} out of ${p.name}`" title="Take out" @click="move(m.id, null)">✕</button>
          <select v-else-if="patrols.length" class="small" :aria-label="`Put ${name(m)} in a ${w.group}`" @change="move(m.id, Number(($event.target as HTMLSelectElement).value))">
            <option value="">Put in…</option>
            <option v-for="q in patrols" :key="q.id" :value="q.id">{{ q.name }}</option>
          </select></template>
        </li>
      </ul>
      <p v-if="shownOn(p?.id ?? null) && last" class="undo" role="status">{{ last.name }} moved to {{ patrolName(last.to) }}. <UiButton variant="link" @click="undo">Undo</UiButton></p>
      <footer v-if="p && edits">
        <select class="ui-input" v-if="addable(p.id).length" :aria-label="`Add a ${w.youth} to ${p.name}`" @change="pick($event, p.id)">
          <option value="">Add {{ w.youth }}…</option>
          <option v-for="m in addable(p.id)" :key="m.id" :value="m.id">{{ name(m) }}{{ m.patrolId !== null ? ` (from ${patrolName(m.patrolId)})` : '' }}</option>
        </select>
        <UiButton variant="link" @click="remove(p)">Remove {{ w.group }}</UiButton>
      </footer>
    </section>
  </div>
  <UiEmpty v-if="!edits && !patrols.length" :title="`No ${w.group}s yet`" />
  <form v-if="edits" class="row tight" @submit.prevent="add">
    <input class="ui-input" v-model="newName" :placeholder="`New ${w.group}`" :aria-label="`New ${w.group}`" maxlength="60" required />
    <UiButton type="submit">Add {{ w.group }}</UiButton>
  </form>
</template>
