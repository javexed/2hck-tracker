<script setup lang="ts">
// Small groups (patrols, lairs, lodges, teams) as a board: a card each, their youth on them, moved by dragging or with the pickers.
import { computed, onMounted, ref } from 'vue'
import type { MemberSummary, Patrol } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'

// The section's own words: a Pack has lairs of cubs.
const w = computed(() => useSession().words)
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
  ;[patrols.value, members.value] = await Promise.all([api.patrols(), api.members()])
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
const people = computed(() => members.value.filter((m) => m.status === 'active' && (m.kind === 'youth' || (m.kind === 'leader' && (withLeaders.value || m.patrolId !== null)))))
const inPatrol = (id: number | null) => people.value.filter((m) => m.patrolId === id)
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
const remove = (p: Patrol) => confirm(`Remove ${p.name}? Its members stay, without a ${w.value.group}.`) && run(() => api.removePatrol(p.id))
</script>

<template>
  <div class="heading">
    <h1>{{ cap(w.group) }}s</h1>
    <label class="check"><input v-model="withLeaders" type="checkbox" />Show leaders</label>
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <div class="patrol-board">
    <section
      v-for="p in [...patrols, null]" :key="p?.id ?? 'none'" class="patrol-card" :class="{ over: over === (p?.id ?? null), none: !p }"
      :aria-label="p?.name ?? `No ${w.group}`"
      @dragover.prevent="over = p?.id ?? null" @dragleave="over = undefined" @drop.prevent="drop(p?.id ?? null)"
    >
      <header>
        <input v-if="p" v-model="names[p.id]" class="patrol-name" :aria-label="`Name of ${p.name}`" maxlength="60" @keydown.enter="rename(p)" @blur="rename(p)" />
        <strong v-else class="patrol-name">No {{ w.group }}</strong>
        <span class="count">{{ inPatrol(p?.id ?? null).length }}</span>
      </header>
      <ul>
        <li
          v-for="m in inPatrol(p?.id ?? null)" :key="m.id" draggable="true" :class="{ dragging: dragging === m.id, leader: m.kind === 'leader' }"
          @dragstart="dragging = m.id" @dragend="dragging = null; over = undefined"
        >
          <RouterLink :to="`/members/${m.id}`" draggable="false">{{ name(m) }}</RouterLink>
          <span v-if="m.kind === 'leader'" class="quiet small">leader</span>
          <button v-if="p" type="button" class="icon-button small" :aria-label="`Take ${name(m)} out of ${p.name}`" title="Take out" @click="move(m.id, null)">✕</button>
          <select v-else-if="patrols.length" class="small" :aria-label="`Put ${name(m)} in a ${w.group}`" @change="move(m.id, Number(($event.target as HTMLSelectElement).value))">
            <option value="">Put in…</option>
            <option v-for="q in patrols" :key="q.id" :value="q.id">{{ q.name }}</option>
          </select>
        </li>
      </ul>
      <p v-if="shownOn(p?.id ?? null) && last" class="undo" role="status">{{ last.name }} moved to {{ patrolName(last.to) }}. <button type="button" class="link" @click="undo">Undo</button></p>
      <footer v-if="p">
        <select v-if="addable(p.id).length" :aria-label="`Add a ${w.youth} to ${p.name}`" @change="pick($event, p.id)">
          <option value="">Add {{ w.youth }}…</option>
          <option v-for="m in addable(p.id)" :key="m.id" :value="m.id">{{ name(m) }}{{ m.patrolId !== null ? ` (from ${patrolName(m.patrolId)})` : '' }}</option>
        </select>
        <button type="button" class="link" @click="remove(p)">Remove {{ w.group }}</button>
      </footer>
    </section>
  </div>
  <form class="row tight" @submit.prevent="add">
    <input v-model="newName" :placeholder="`New ${w.group}`" :aria-label="`New ${w.group}`" maxlength="60" required />
    <button type="submit">Add {{ w.group }}</button>
  </form>
</template>
