<script setup lang="ts">
// The year's roll-over: mark the youth who moved up or left, all at once.
import { computed, onMounted, reactive, ref } from 'vue'
import type { MemberSummary, Patrol } from 'shared'
import { api, problemText } from '../api'
import { today } from '../lib/dates'
import { useSession } from '../stores/session'

const session = useSession()

type Choice = 'stay' | 'moved_up' | 'withdrawn' | 'transferred'
const CHOICES: [Choice, string][] = [['stay', 'Staying'], ['moved_up', 'Moved up'], ['withdrawn', 'Left'], ['transferred', 'Transferred']]
const youth = ref<MemberSummary[]>([])
const patrols = ref<Patrol[]>([])
const choice = reactive<Record<number, Choice>>({})
const on = ref(today())
const problem = ref('')
const done = ref('')
const busy = ref(false)
async function load() {
  const [m, p] = await Promise.all([api.members(), api.patrols()])
  patrols.value = p
  youth.value = m.filter((x) => x.kind === 'youth' && x.status === 'active')
  for (const y of youth.value) choice[y.id] ??= 'stay'
}
onMounted(() => load().catch((e) => (problem.value = problemText(e))))
const changes = computed(() => youth.value.filter((y) => choice[y.id] !== 'stay').map((y) => ({ memberId: y.id, status: choice[y.id] as Exclude<Choice, 'stay'> })))
const patrol = (id: number | null) => patrols.value.find((p) => p.id === id)?.name ?? ''
async function apply() {
  if (!changes.value.length || !confirm(`Mark ${changes.value.length} as no longer in the ${session.words.unit} from ${on.value}?`)) return
  busy.value = true
  problem.value = ''
  try {
    const { changed } = await api.rollOver({ on: on.value, changes: changes.value })
    done.value = `${changed} marked. Their badges, attendance and wallets are kept.`
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
</script>

<template>
  <p><RouterLink to="/members">← Members</RouterLink></p>
  <h1>Year roll-over</h1>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <p v-if="done" class="notice" role="status">{{ done }}</p>
  <table class="stock stacked">
    <thead><tr><th>{{ session.names.youth }}</th><th>{{ session.names.group }}</th><th>Next year</th></tr></thead>
    <tbody>
      <tr v-for="y in youth" :key="y.id">
        <td><RouterLink :to="`/members/${y.id}`">{{ y.firstName }} {{ y.lastName }}</RouterLink></td>
        <td class="quiet">{{ patrol(y.patrolId) }}</td>
        <td>
          <div class="segmented" role="radiogroup" :aria-label="`${y.firstName}: next year`">
            <label v-for="[value, label] in CHOICES" :key="value" :class="{ on: choice[y.id] === value }"><input v-model="choice[y.id]" type="radio" :value="value" />{{ label }}</label>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
  <div class="row">
    <label>From<input v-model="on" type="date" required /></label>
    <button type="button" :disabled="busy || !changes.length" @click="apply">Mark {{ changes.length || '' }}</button>
  </div>
</template>
