<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { STATUS_LABELS, type MemberKind, type MemberSummary, type Patrol } from 'shared'
import { api, problemText } from '../api'
import { useRouter } from 'vue-router'
import { useSession } from '../stores/session'

const session = useSession()
const router = useRouter()
const members = ref<MemberSummary[]>([])
const patrols = ref<Patrol[]>([])
const problem = ref('')
const loaded = ref(false)
const showInactive = ref(false)
const search = ref('')

onMounted(async () => {
  try {
    ;[members.value, patrols.value] = await Promise.all([api.members(), api.patrols()])
    // A scout's list is just themself: go straight to their page.
    if (session.me?.role === 'youth' && members.value.length === 1) return void router.replace(`/members/${members.value[0]!.id}`)
  } catch (e) {
    problem.value = problemText(e)
  }
  loaded.value = true
})

const patrolName = (id: number | null) => patrols.value.find((p) => p.id === id)?.name ?? ''
const inactiveCount = computed(() => members.value.filter((m) => m.status !== 'active').length)
const shown = computed(() => {
  const q = search.value.trim().toLowerCase()
  return members.value.filter(
    (m) => (showInactive.value || m.status === 'active') && (!q || `${m.firstName} ${m.lastName}`.toLowerCase().includes(q)),
  )
})
const GROUPS: [MemberKind, string][] = [
  ['youth', 'Youth'],
  ['leader', 'Leaders'],
  ['parent', 'Parents'],
  ['other', 'Commissioner, committee and others'],
]
const groups = computed(() =>
  GROUPS.map(([kind, title]) => ({ kind, title, members: shown.value.filter((m) => m.kind === kind) })).filter((g) => g.members.length),
)
</script>

<template>
  <div class="heading">
    <h1>{{ session.seesRoster ? 'Members' : 'My family' }}</h1>
    <RouterLink v-if="session.editsRoster" to="/rollover" class="button">Year roll-over</RouterLink>
    <RouterLink v-if="session.editsRoster" to="/members/new" class="button">Add member</RouterLink>
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <template v-else-if="loaded">
    <div v-if="session.seesRoster" class="row tools">
      <input v-model="search" type="search" placeholder="Search" aria-label="Search" />
      <label v-if="inactiveCount" class="check"><input v-model="showInactive" type="checkbox" /> Inactive ({{ inactiveCount }})</label>
    </div>
    <section v-for="g in groups" :key="g.kind" :aria-label="g.title">
      <h2 v-if="session.seesRoster">{{ g.title }} <span class="count">{{ g.members.length }}</span></h2>
      <table>
        <tbody>
          <tr v-for="m in g.members" :key="m.id" :class="{ inactive: m.status !== 'active' }">
            <td><RouterLink :to="`/members/${m.id}`">{{ m.firstName }} {{ m.lastName }}</RouterLink></td>
            <td>{{ session.roleLabel(m.role) }}</td>
            <td>{{ patrolName(m.patrolId) }}</td>
            <td v-if="m.status !== 'active'">{{ STATUS_LABELS[m.status] }}</td>
          </tr>
        </tbody>
      </table>
    </section>
    <p v-if="!groups.length" class="quiet">None.</p>
  </template>
</template>
