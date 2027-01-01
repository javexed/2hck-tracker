<script setup lang="ts">
// Every report on one page. The season report is for Scouters who see the roster, the commissioner and
// the committee; attendance, hours and badges awarded for those who see the roster; money for those who handle it.
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { EQUIPMENT_CONDITIONS } from 'shared'
import type { AttendanceReport, AwardReport, Inventory, MoneyReport, Records, Seacan, ServicePins, TallyReport, UniformSizes, WallChart } from 'shared'
import { api, problemText } from '../api'
import { day, dollars, today } from '../lib/dates'
import { useSession } from '../stores/session'
import SeasonView from './SeasonView.vue'
import ReadinessView from './ReadinessView.vue'
import { UiButton, UiCheck, UiField, UiInput, UiNotice, UiPageHeading, UiTag } from '../ui'

const session = useSession()
type Kind = 'season' | 'attendance' | 'hours' | 'awards' | 'chart' | 'uniforms' | 'pins' | 'inventory' | 'readiness' | 'money'
// Inventory as one list to print: the badge box, the section's gear and the seacan. A part this person may not see is left out.
const stock = ref<{ badges: Inventory['badges'] | null; gear: Records['equipment'] | null; seacan: Seacan['items'] | null } | null>(null)
const CONDITION: Record<string, string> = EQUIPMENT_CONDITIONS
const KINDS = computed<[Kind, string][]>(() => [
  ...(session.seesRoster || session.decidesForms ? [['season', 'Season'] as [Kind, string]] : []),
  ...(session.seesRoster ? [['attendance', 'Attendance'], ['hours', 'Hours and nights'], ['awards', 'Badges awarded'], ['chart', 'Wall chart'], ['uniforms', 'Uniform sizes'], ['pins', 'Service pins'], ['inventory', 'Inventory']] as [Kind, string][] : []),
  ...(session.seesRoster || session.decidesForms ? [['readiness', 'Scouter readiness'] as [Kind, string]] : []),
  ...(session.seesRoster && session.handlesMoney ? [['money', 'Money'] as [Kind, string]] : []),
])
// The report in view is kept in the address, so a link or the back button returns to it.
const route = useRoute()
const router = useRouter()
const kind = ref<Kind>(KINDS.value.find(([k]) => k === route.query.show)?.[0] ?? KINDS.value[0]?.[0] ?? 'season')
watch(kind, (k) => void router.replace({ query: k === KINDS.value[0]?.[0] ? {} : { show: k } }))

// The Scouting year starts in September.
const now = today()
const from = ref(`${Number(now.slice(0, 4)) - (Number(now.slice(5, 7)) < 9 ? 1 : 0)}-09-01`)
const to = ref(now)
const problem = ref('')
const attendance = ref<AttendanceReport | null>(null)
const tally = ref<TallyReport | null>(null)
const requirement = ref('')
const awards = ref<AwardReport | null>(null)
const chart = ref<WallChart | null>(null)
const uniforms = ref<UniformSizes | null>(null)
const pins = ref<ServicePins | null>(null)
/** Youth and Scouters each in their own table. */
const pinGroups = computed(() => [
  { title: `${session.words.youth.charAt(0).toUpperCase()}${session.words.youth.slice(1)}s`, people: (pins.value?.people ?? []).filter((p) => p.kind !== 'leader') },
  { title: 'Scouters', people: (pins.value?.people ?? []).filter((p) => p.kind === 'leader') },
].filter((g) => g.people.length))
async function givePin(memberId: number, years: number) {
  try { pins.value = await api.giveServicePin(memberId, years) } catch (e) { problem.value = problemText(e) }
}
const short = (skill: string) => skill.replace(/ Skills$/, '')
const money = ref<MoneyReport | null>(null)
const grid = ref(false)
const detail = ref(false)

async function load() {
  problem.value = ''
  try {
    if (kind.value === 'season' || kind.value === 'readiness') return
    if (kind.value === 'inventory') {
      const [b, g, s] = await Promise.allSettled([api.inventory(), api.records(), api.seacan()])
      stock.value = { badges: b.status === 'fulfilled' ? b.value.badges.filter((x) => x.onHand || x.owed || x.minimum) : null, gear: g.status === 'fulfilled' ? g.value.equipment : null, seacan: s.status === 'fulfilled' ? s.value.items : null }
      return
    }
    if (kind.value === 'attendance') attendance.value = await api.attendanceReport(from.value, to.value)
    else if (kind.value === 'hours') {
      tally.value = await api.tallyReport(from.value, to.value, requirement.value || undefined)
      requirement.value = tally.value.requirementId
    } else if (kind.value === 'awards') awards.value = await api.awardReport(from.value, to.value)
    else if (kind.value === 'chart') chart.value = await api.wallChart()
    else if (kind.value === 'uniforms') uniforms.value = await api.uniformSizes()
    else if (kind.value === 'pins') pins.value = await api.servicePins()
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
  <UiPageHeading title="Reports">
    <UiButton class="no-print" @click="print">Print</UiButton>
  </UiPageHeading>
  <div v-if="KINDS.length > 1" class="ui-segmented no-print" role="radiogroup" aria-label="Report">
    <label v-for="[k, label] in KINDS" :key="k" :class="{ on: kind === k }"><input v-model="kind" type="radio" :value="k" />{{ label }}</label>
  </div>
  <SeasonView v-if="kind === 'season'" embedded />
  <template v-else-if="kind === 'readiness'">
    <p class="quiet">Which Scouters are ready to work with youth, as of today. Dates are recorded on <RouterLink to="/qualifications">Scouter readiness</RouterLink>.</p>
    <ReadinessView embedded />
  </template>
  <template v-else-if="kind === 'inventory'">
    <p class="quiet">What the section has, as of today. Counts are changed on <RouterLink to="/inventory">Inventory</RouterLink>.</p>
    <template v-if="stock?.badges">
      <h2>Badge box <span class="count">{{ stock.badges.length }}</span></h2>
      <p v-if="!stock.badges.length" class="quiet">Nothing counted yet.</p>
      <table v-else class="attendance">
        <thead><tr><th>Badge</th><th class="num">In the box</th><th class="num">Awarded, not handed out</th><th class="num">Keep at least</th><th class="num">To order</th></tr></thead>
        <tbody><tr v-for="b in stock.badges" :key="b.badgeId"><td>{{ b.name }}</td><td class="num">{{ b.onHand }}</td><td class="num">{{ b.owed || '' }}</td><td class="num">{{ b.minimum || '' }}</td><td class="num"><strong v-if="b.toOrder">{{ b.toOrder }}</strong></td></tr></tbody>
      </table>
    </template>
    <template v-if="stock?.gear">
      <h2>Gear <span class="count">{{ stock.gear.length }}</span></h2>
      <p v-if="!stock.gear.length" class="quiet">No gear listed yet.</p>
      <table v-else class="attendance">
        <thead><tr><th>Item</th><th class="num">How many</th><th>Condition</th><th>Kept</th><th>Notes</th></tr></thead>
        <tbody><tr v-for="g in stock.gear" :key="g.id"><td>{{ g.name }}</td><td class="num">{{ g.quantity }}</td><td>{{ CONDITION[g.condition] ?? g.condition }}</td><td>{{ g.inSeacan ? 'In the seacan' : g.location }}</td><td>{{ g.notes }}</td></tr></tbody>
      </table>
    </template>
    <template v-if="stock?.seacan">
      <h2>Seacan <span class="count">{{ stock.seacan.length }}</span></h2>
      <p v-if="!stock.seacan.length" class="quiet">Nothing in the seacan yet.</p>
      <table v-else class="attendance">
        <thead><tr><th>Item</th><th class="num">How many</th><th class="num">Out now</th><th>Condition</th><th>Belongs to</th><th>Kept</th></tr></thead>
        <tbody><tr v-for="x in stock.seacan" :key="x.id"><td>{{ x.name }}</td><td class="num">{{ x.quantity }}</td><td class="num">{{ x.out || '' }}</td><td>{{ CONDITION[x.condition] ?? x.condition }}</td><td>{{ x.owner }}</td><td>{{ x.location }}</td></tr></tbody>
      </table>
    </template>
    <p v-if="stock && !stock.badges && !stock.gear && !stock.seacan" class="quiet">There is no inventory you can see.</p>
  </template>
  <form v-else-if="kind !== 'chart' && kind !== 'uniforms' && kind !== 'pins'" class="form row no-print" @submit.prevent="load">
    <UiInput v-model="from" type="date" required label="From" />
    <UiInput v-model="to" type="date" required label="To" />
    <UiField v-if="kind === 'hours' && tally" v-slot="fl" label="What"><select :id="fl.id" class="ui-input" v-model="requirement" @change="load"><option v-for="k in tally.kinds" :key="k.requirementId" :value="k.requirementId">{{ k.label }}</option></select></UiField>
    <UiButton type="submit">Show</UiButton>
    <UiCheck v-if="kind === 'attendance'" v-model="grid">Event by event</UiCheck>
    <UiCheck v-if="kind === 'hours'" v-model="detail">Each entry</UiCheck>
  </form>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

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
    <template v-if="tally.adults?.length">
      <h2>Adults <span class="count">{{ tally.adults.length }}</span></h2>
      <p class="quiet">Hours at events they came to, {{ from }} to {{ to }}.</p>
      <table>
        <thead><tr><th>Name</th><th class="num">Events</th><th class="num">Hours</th></tr></thead>
        <tbody><tr v-for="a in tally.adults" :key="a.memberId"><td><RouterLink :to="`/members/${a.memberId}`">{{ a.name }}</RouterLink></td><td class="num">{{ a.events }}</td><td class="num">{{ num(a.hours) }}</td></tr></tbody>
      </table>
    </template>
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
          <td><RouterLink :to="`/members/${m.memberId}`">{{ m.name }}</RouterLink><UiTag v-if="m.kind !== 'youth'">{{ m.kind }}</UiTag></td>
          <td class="num">{{ dollars(m.chargedCents) }}</td><td class="num">{{ dollars(m.paidCents) }}</td>
          <td class="no-print"><RouterLink v-if="m.paidCents" :to="`/members/${m.memberId}/receipt?from=${from}&to=${to}`">Receipt</RouterLink></td>
        </tr>
        <tr class="total"><td>Total</td><td class="num">{{ dollars(sum(money, 'chargedCents')) }}</td><td class="num">{{ dollars(sum(money, 'paidCents')) }}</td><td class="no-print"></td></tr>
      </tbody>
    </table>
  </template>

  <template v-if="kind === 'pins' && pins">
    <p class="quiet">Years in Scouting, from “In Scouting since” on each member's page (or the day they joined), and the last year-pin recorded as given.</p>
    <template v-for="g in pinGroups" :key="g.title">
    <h2>{{ g.title }} <span class="count">{{ g.people.length }}</span></h2>
    <div class="wide"><table class="attendance">
      <thead><tr><th>Name</th><th>Since</th><th class="num">Years</th><th>Pin given</th><th class="no-print"></th></tr></thead>
      <tbody>
        <tr v-for="p in g.people" :key="p.memberId">
          <td><RouterLink :to="`/members/${p.memberId}`">{{ p.name }}</RouterLink></td>
          <td>{{ p.since ?? 'Not known' }}</td>
          <td class="num">{{ p.since ? p.years : '' }}</td>
          <td>{{ p.given ? `${p.given}-year${p.givenOn ? `, ${p.givenOn}` : ''}` : '' }} <strong v-if="p.years > p.given" class="due">{{ p.years }}-year pin due</strong></td>
          <td class="no-print"><UiButton v-if="pins.may.give && p.years > p.given" variant="soft" @click="givePin(p.memberId, p.years)">Given</UiButton><UiButton v-else-if="pins.may.give && p.given" variant="link" @click="givePin(p.memberId, 0)">Undo</UiButton></td>
        </tr>
      </tbody>
    </table></div>
    </template>
  </template>

  <template v-if="kind === 'uniforms' && uniforms">
    <p class="quiet">Uniform shirt sizes of the active youth and Scouters, for ordering. A size is set on the member's page, by a Scouter or the family.</p>
    <p v-if="!uniforms.sizes.length" class="quiet">No sizes recorded yet.</p>
    <table v-else class="attendance">
      <thead><tr><th>Size</th><th class="num">How many</th><th>Who</th></tr></thead>
      <tbody><tr v-for="z in uniforms.sizes" :key="z.size"><td>{{ z.size }}</td><td class="num">{{ z.people.length }}</td><td><template v-for="(p, i) in z.people" :key="p.memberId"><RouterLink :to="`/members/${p.memberId}`">{{ p.name }}</RouterLink>{{ i < z.people.length - 1 ? ', ' : '' }}</template></td></tr></tbody>
    </table>
    <p v-if="uniforms.unknown.length" class="quiet no-print">No size yet ({{ uniforms.unknown.length }}): <template v-for="(p, i) in uniforms.unknown" :key="p.memberId"><RouterLink :to="`/members/${p.memberId}`">{{ p.name }}</RouterLink>{{ i < uniforms.unknown.length - 1 ? ', ' : '' }}</template></p>
  </template>

  <template v-if="kind === 'chart' && chart">
    <p class="quiet">Outdoor Adventure Skills: the stage each {{ session.words.youth }} has completed, as of today.</p>
    <p v-if="!chart.youth.length" class="quiet">No active youth in this section.</p>
    <div v-else class="scroll-x">
      <table class="attendance wall">
        <thead><tr><th>Name</th><th v-for="k in chart.skills" :key="k" class="tilt">{{ short(k) }}</th><th class="tilt">Other badges</th></tr></thead>
        <tbody>
          <template v-for="(y, i) in chart.youth" :key="y.memberId">
            <tr v-if="y.group && y.group !== chart.youth[i - 1]?.group" class="sub"><td :colspan="chart.skills.length + 2"><strong>{{ y.group }}</strong></td></tr>
            <tr>
              <td><RouterLink :to="`/members/${y.memberId}`">{{ y.name }}</RouterLink></td>
              <td v-for="(n, j) in y.stages" :key="j" class="mark" :data-stage="n || undefined">{{ n || '' }}</td>
              <td class="mark">{{ y.others || '' }}</td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </template>
</template>

<style scoped>
.wall td.mark { text-align: center; font-weight: 600; min-width: 2.2rem; }
.wall td[data-stage] { background: color-mix(in srgb, var(--ok) 18%, transparent); }
.due { color: var(--warn); display: block; }
.wide { overflow-x: auto; }
</style>
