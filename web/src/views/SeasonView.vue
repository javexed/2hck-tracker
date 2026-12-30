<script setup lang="ts">
// A season on one page: what the troop did, of what kinds, toward which
// Program Areas, who planned it, and how it went. Made to be printed.
import { computed, onMounted, ref, watch } from 'vue'
import { LED_BY, PROGRAM_AREAS, type SeasonReport } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'
import { useSession } from '../stores/session'
import { UiButton, UiNotice, UiPageHeading } from '../ui'

const session = useSession()
// On the Reports page it is one report among the others, under that page's heading.
defineProps<{ embedded?: boolean }>()

// The Scouting year: fall from September, winter from January, spring from April, summer in July and August.
const SEASONS = [['Winter', '01-01', '03-31'], ['Spring', '04-01', '06-30'], ['Summer', '07-01', '08-31'], ['Fall', '09-01', '12-31']] as const
const now = today()
const thisYear = Number(now.slice(0, 4))
const choices = [thisYear, thisYear - 1, thisYear - 2].flatMap((y) => [...SEASONS].reverse().map(([name, a, b]) => ({ label: `${name} ${y}`, from: `${y}-${a}`, to: `${y}-${b}` }))).filter((c) => c.from <= now)
choices.unshift({ label: `Scouting year ${now.slice(5) >= '09-01' ? thisYear : thisYear - 1}–${(now.slice(5) >= '09-01' ? thisYear : thisYear - 1) + 1}`, from: `${now.slice(5) >= '09-01' ? thisYear : thisYear - 1}-09-01`, to: `${(now.slice(5) >= '09-01' ? thisYear : thisYear - 1) + 1}-08-31` })
const picked = ref(1)
const season = computed(() => choices[picked.value]!)
const r = ref<SeasonReport | null>(null)
const problem = ref('')
async function load() {
  problem.value = ''
  try {
    r.value = await api.seasonReport(season.value.from, season.value.to)
  } catch (e) {
    problem.value = problemText(e)
  }
}
onMounted(load)
watch(picked, load)

const areaName = (id: string) => PROGRAM_AREAS.find((a) => a.id === id)?.name ?? id
const most = (ns: number[]) => Math.max(1, ...ns)
const width = (n: number, of: number) => `${Math.round((n / of) * 100)}%`
const missing = computed(() => r.value?.byArea.filter((a) => !a.n).map((a) => areaName(a.area)) ?? [])
const ledKnown = computed(() => (r.value ? r.value.events - r.value.led.unknown : 0))
const FACES = ['', 'Not good', 'Meh', 'OK', 'Good', 'Great']
const face = (n: number) => `${FACES[Math.round(n)]} (${n} of 5)`
const done = (e: SeasonReport['list'][number]) => e.startsAt <= new Date().toISOString()
// "Camping Skills 1, Camping Skills 2, Camping Skills 3" reads better as "Camping Skills 1–3".
function badgeLine(names: string[]) {
  const stages = new Map<string, number[]>()
  const other: string[] = []
  for (const n of names) { const m = /^(.*) (\d+)$/.exec(n); if (m) stages.set(m[1]!, [...(stages.get(m[1]!) ?? []), Number(m[2])]); else other.push(n) }
  const run = (ns: number[]) => { ns.sort((a, b) => a - b); return ns.length > 2 && ns.at(-1)! - ns[0]! === ns.length - 1 ? `${ns[0]}–${ns.at(-1)}` : ns.join(', ') }
  return [...[...stages].map(([skill, ns]) => `${skill} ${run(ns)}`), ...other].join(' · ')
}
const print = () => window.print()
</script>

<template>
  <div class="heading no-print">
    <UiPageHeading v-if="!embedded" title="Season report" />
    <label class="inline">Season
      <select class="ui-input" v-model.number="picked"><option v-for="(c, i) in choices" :key="c.label" :value="i">{{ c.label }}</option></select>
    </label>
    <UiButton v-if="!embedded" @click="print">Print</UiButton>
  </div>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <article v-if="r" class="season">
    <header>
      <img :src="'/api/logo'" alt="" height="44" />
      <div><h2>{{ season.label }}</h2><p class="quiet">{{ day(`${r.from}T12:00:00`) }} to {{ day(`${r.to}T12:00:00`) }} · Plan, Do, Review</p></div>
    </header>

    <p v-if="!r.events" class="quiet">Nothing on the calendar for this season.</p>
    <template v-else>
      <div class="tiles">
        <div><strong>{{ r.events }}</strong>activities</div>
        <div><strong>{{ r.attendances }}</strong>times a {{ session.words.youth }} came</div>
        <div><strong>{{ r.nights }}</strong>nights at camp</div>
        <div v-if="r.hikes"><strong>{{ r.hikes }}</strong>hikes</div>
        <div><strong>{{ r.serviceHours }}</strong>service hours</div>
        <div><strong>{{ r.signedOff }}</strong>requirements signed off</div>
        <div><strong>{{ r.awards.reduce((n, a) => n + a.n, 0) }}</strong>badges awarded</div>
      </div>

      <div class="columns">
        <section aria-label="Program Areas">
          <h3>Program Areas</h3>
          <div v-for="a in r.byArea" :key="a.area" class="bar-row"><span>{{ areaName(a.area) }}</span><span class="track"><i :style="{ width: width(a.n, most(r.byArea.map((x) => x.n))) }"></i></span><b>{{ a.n }}</b></div>
          <p v-if="missing.length" class="gap">Nothing yet in {{ missing.join(', ') }}.</p>
          <p v-if="r.untagged" class="quiet small no-print">{{ r.untagged }} {{ r.untagged === 1 ? 'activity has' : 'activities have' }} no Program Area: set it on the event.</p>
        </section>
        <section aria-label="Kinds of activity">
          <h3>What we did</h3>
          <div v-for="k in r.byKind" :key="k.kind" class="bar-row"><span>{{ k.kind }}</span><span class="track"><i :style="{ width: width(k.n, most(r.byKind.map((x) => x.n))) }"></i></span><b>{{ k.n }}</b></div>
        </section>
      </div>

      <div class="columns">
        <section aria-label="Plan">
          <h3>Plan: who planned it</h3>
          <p v-if="!ledKnown" class="quiet">Not recorded yet. Set "Planned by" on each event.</p>
          <template v-else>
            <div v-for="(label, key) in LED_BY" :key="key" class="bar-row"><span>{{ label }}</span><span class="track"><i :style="{ width: width(r.led[key], ledKnown) }"></i></span><b>{{ r.led[key] }}</b></div>
            <p v-if="r.led.unknown" class="quiet small">{{ r.led.unknown }} not said.</p>
          </template>
        </section>
        <section aria-label="Review">
          <h3>Review: how it went</h3>
          <p>{{ r.reviewed }} of {{ r.list.filter(done).length }} activities reviewed<template v-if="r.rating">. {{ session.names.youth }}s said: <strong>{{ face(r.rating) }}</strong></template>.</p>
          <template v-if="r.awards.length">
            <h3>Badges awarded</h3>
            <p>{{ r.awards.map((a) => (a.n > 1 ? `${a.name} × ${a.n}` : a.name)).join(' · ') }}</p>
          </template>
        </section>
      </div>

      <section aria-label="Activities">
        <h3>The season, activity by activity</h3>
        <div v-for="e in r.list" :key="e.id" class="activity" :class="{ ahead: !done(e) }">
          <div class="when">{{ day(e.startsAt) }}</div>
          <div>
            <strong><RouterLink :to="`/events/${e.id}`">{{ e.title }}</RouterLink></strong>
            <span class="quiet"> · {{ e.kind || 'Other' }}<template v-if="done(e)"> · {{ e.came }} came</template><template v-else> · still to come</template><template v-if="e.nights"> · {{ e.nights }} {{ e.nights === 1 ? 'night' : 'nights' }}</template></span>
            <div v-if="e.areas.length || e.ledBy" class="small"><span v-for="a in e.areas" :key="a" class="tag">{{ areaName(a) }}</span><span v-if="e.ledBy" class="tag plan">{{ LED_BY[e.ledBy as keyof typeof LED_BY] }}{{ e.lead ? `: ${e.lead}` : '' }}</span></div>
            <div v-if="e.aims"><b>Plan</b> {{ e.aims }}</div>
            <div v-if="e.badges.length"><b>Do</b> {{ badgeLine(e.badges) }}</div>
            <div v-if="e.review"><b>Review</b> {{ e.review }}</div>
            <div v-if="e.ratings" class="small">{{ session.names.youth }}s: {{ face(e.rating!) }}, {{ e.ratings }} {{ e.ratings === 1 ? 'answer' : 'answers' }}<template v-for="q in e.quotes" :key="q.firstName + q.text"> · “{{ q.text }}” <span class="quiet">{{ q.firstName }}</span></template></div>
          </div>
        </div>
      </section>
    </template>
  </article>
</template>
