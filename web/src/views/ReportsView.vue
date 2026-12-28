<script setup lang="ts">
// Reports for leaders, each over a stretch of dates: attendance, a counted
// requirement (volunteer hours, nights at camp), badges awarded, and money.
import { computed, onMounted, ref, watch } from 'vue'
import type { AttendanceReport, AwardReport, MoneyReport, TallyReport } from 'shared'
import { api, problemText } from '../api'
import { day, dollars, today } from '../lib/dates'
import { useSession } from '../stores/session'

const session = useSession()
type Kind = 'attendance' | 'hours' | 'awards' | 'money'
const KINDS = computed<[Kind, string][]>(() => [['attendance', 'Attendance'], ['hours', 'Hours and nights'], ['awards', 'Badges awarded'], ...(session.handlesMoney ? [['money', 'Money'] as [Kind, string]] : [])])
const kind = ref<Kind>('attendance')

// The Scouting year starts in September.
const now = today()
const from = ref(`${Number(now.slice(0, 4)) - (Number(now.slice(5, 7)) < 9 ? 1 : 0)}-09-01`)
const to = ref(now)
const problem = ref('')
const attendance = ref<AttendanceReport | null>(null)
const tally = ref<TallyReport | null>(null)
const requirement = ref('')
const awards = ref<AwardReport | null>(null)
const money = ref<MoneyReport | null>(null)
const grid = ref(false)
const detail = ref(false)

async function load() {
  problem.value = ''
  try {
    if (kind.value === 'attendance') attendance.value = await api.attendanceReport(from.value, to.value)
    else if (kind.value === 'hours') {
      tally.value = await api.tallyReport(from.value, to.value, requirement.value || undefined)
      requirement.value = tally.value.requirementId
    } else if (kind.value === 'awards') awards.value = await api.awardReport(from.value, to.value)
    else money.value = await api.moneyReport(from.value, to.value)
  } catch (e) {
    problem.value = problemText(e)
  }
}
onMounted(load)
watch(kind, load)

const youth = computed(() => attendance.value?.members.filter((m) => m.kind === 'youth') ?? [])
const leaders = computed(() => attendance.value?.members.filter((m) => m.kind !== 'youth') ?? [])
const total = computed(() => attendance.value?.events.length ?? 0)
const num = (n: number) => String(Math.round(n * 100) / 100)
const sum = (list: MoneyReport, key: 'chargedCents' | 'paidCents') => list.reduce((n, m) => n + m[key], 0)
const print = () => window.print()
</script>

<template>
  <div class="heading">
    <h1>Reports</h1>
    <button type="button" class="no-print" @click="print">Print</button>
  </div>
  <div class="segmented no-print" role="radiogroup" aria-label="Report">
    <label v-for="[k, label] in KINDS" :key="k" :class="{ on: kind === k }"><input v-model="kind" type="radio" :value="k" />{{ label }}</label>
  </div>
  <form class="form row no-print" @submit.prevent="load">
    <label>From<input v-model="from" type="date" required /></label>
    <label>To<input v-model="to" type="date" required /></label>
    <label v-if="kind === 'hours' && tally" class="grow">What
      <select v-model="requirement" @change="load"><option v-for="k in tally.kinds" :key="k.requirementId" :value="k.requirementId">{{ k.label }}</option></select>
    </label>
    <button type="submit">Show</button>
    <label v-if="kind === 'attendance'" class="check"><input v-model="grid" type="checkbox" /> Event by event</label>
    <label v-if="kind === 'hours'" class="check"><input v-model="detail" type="checkbox" /> Each entry</label>
  </form>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>

  <template v-if="kind === 'attendance' && attendance">
    <p class="quiet">Attendance: {{ total }} {{ total === 1 ? 'event' : 'events' }} with attendance taken, {{ from }} to {{ to }}.</p>
    <template v-for="group in [{ name: 'Youth', list: youth }, { name: 'Scouters', list: leaders }]" :key="group.name">
      <h2 v-if="group.list.length">{{ group.name }}</h2>
      <div v-if="group.list.length" class="scroll-x">
        <table class="attendance">
          <thead>
            <tr><th>Name</th><th>Came</th><th v-if="!grid">Of {{ total }}</th>
              <template v-if="grid"><th v-for="e in attendance.events" :key="e.id" class="tilt" :title="`${e.title}, ${day(e.startsAt)}`"><RouterLink :to="`/events/${e.id}`">{{ day(e.startsAt) }}</RouterLink></th></template>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in group.list" :key="m.memberId" :class="{ quiet: !m.active }">
              <td><RouterLink :to="`/members/${m.memberId}`">{{ m.name }}</RouterLink></td>
              <td>{{ m.came.length }}</td>
              <td v-if="!grid">{{ total ? Math.round((100 * m.came.length) / total) : 0 }}%</td>
              <template v-if="grid"><td v-for="e in attendance.events" :key="e.id" class="mark">{{ m.came.includes(e.id) ? '✓' : '' }}</td></template>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </template>

  <template v-if="kind === 'hours' && tally">
    <p class="quiet">{{ tally.kinds.find((k) => k.requirementId === tally!.requirementId)?.label }}, {{ from }} to {{ to }}.</p>
    <p v-if="!tally.members.length" class="quiet">Nothing recorded.</p>
    <table v-else class="attendance">
      <thead><tr><th>Name</th><th class="num">In these dates</th><th class="num">Count today</th></tr></thead>
      <tbody>
        <template v-for="m in tally.members" :key="m.memberId">
          <tr :class="{ quiet: !m.active }">
            <td><RouterLink :to="`/members/${m.memberId}`">{{ m.name }}</RouterLink></td><td class="num">{{ num(m.inRange) }}</td><td class="num">{{ num(m.total) }}</td>
          </tr>
          <tr v-for="(e, i) in detail ? m.entries : []" :key="`${m.memberId}-${i}`" class="sub">
            <td colspan="3">{{ day(e.day) }}: {{ e.set ? 'set to ' : '' }}{{ num(e.amount) }}
              <RouterLink v-if="e.eventId" :to="`/events/${e.eventId}`">{{ e.eventTitle }}</RouterLink><template v-if="e.notes"> · {{ e.notes }}</template></td>
          </tr>
        </template>
      </tbody>
    </table>
  </template>

  <template v-if="kind === 'awards' && awards">
    <p class="quiet">Badges awarded: {{ awards.reduce((n, b) => n + b.awards.length, 0) }}, {{ from }} to {{ to }}.</p>
    <table v-if="awards.length" class="attendance">
      <thead><tr><th>Badge</th><th>{{ session.names.youth }}</th><th>Awarded</th><th>Handed out</th></tr></thead>
      <tbody>
        <template v-for="b in awards" :key="b.badgeId">
          <tr v-for="(a, i) in b.awards" :key="`${b.badgeId}-${a.memberId}`">
            <td><RouterLink v-if="i === 0" :to="`/badges/${b.badgeId}`">{{ b.badgeName }}</RouterLink></td>
            <td><RouterLink :to="`/members/${a.memberId}`">{{ a.name }}</RouterLink></td><td>{{ day(a.day) }}</td><td>{{ a.handedOut ? '✓' : '' }}</td>
          </tr>
        </template>
      </tbody>
    </table>
  </template>

  <template v-if="kind === 'money' && money">
    <p class="quiet">Money: events starting and payments dated {{ from }} to {{ to }}.</p>
    <p v-if="!money.length" class="quiet">Nothing in these dates.</p>
    <table v-else class="attendance">
      <thead><tr><th>Name</th><th class="num">Charged</th><th class="num">Paid</th><th class="no-print"></th></tr></thead>
      <tbody>
        <tr v-for="m in money" :key="m.memberId">
          <td><RouterLink :to="`/members/${m.memberId}`">{{ m.name }}</RouterLink><span v-if="m.kind !== 'youth'" class="tag">{{ m.kind }}</span></td>
          <td class="num">{{ dollars(m.chargedCents) }}</td><td class="num">{{ dollars(m.paidCents) }}</td>
          <td class="no-print"><RouterLink v-if="m.paidCents" :to="`/members/${m.memberId}/receipt?from=${from}&to=${to}`">Receipt</RouterLink></td>
        </tr>
        <tr class="total"><td>Total</td><td class="num">{{ dollars(sum(money, 'chargedCents')) }}</td><td class="num">{{ dollars(sum(money, 'paidCents')) }}</td><td class="no-print"></td></tr>
      </tbody>
    </table>
  </template>
</template>
