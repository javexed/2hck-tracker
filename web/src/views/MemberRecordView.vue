<script setup lang="ts">
// A youth's Scouting record on one page: a Scouting year (a year in review), or everything,
// to print and take along when they move to another group.
import { computed, onMounted, ref, watch } from 'vue'
import { ROLE_LABELS, STATUS_LABELS, type MemberRecord } from 'shared'
import { api, problemText } from '../api'
import { day, month, today, when } from '../lib/dates'
import { UiButton, UiNotice, UiPageHeading } from '../ui'

const props = defineProps<{ id: number; year?: string }>()
const now = today()
const started = now.slice(5) >= '09-01' ? Number(now.slice(0, 4)) : Number(now.slice(0, 4)) - 1
const choices = [
  ...[0, 1, 2, 3].map((back) => ({ label: `Scouting year ${started - back}–${started - back + 1}`, from: `${started - back}-09-01`, to: `${started - back + 1}-08-31` })),
  { label: 'Everything', from: '', to: '' },
]
const picked = ref(props.year ? 0 : choices.length - 1)
const range = computed(() => choices[picked.value]!)
const whole = computed(() => !range.value.from)
const r = ref<MemberRecord | null>(null)
const problem = ref('')
async function load() {
  problem.value = ''
  try { r.value = await api.memberRecord(props.id, range.value.from, range.value.to) } catch (e) { problem.value = problemText(e) }
}
onMounted(load)
watch(picked, load)

const months = computed(() => {
  const groups: { month: string; events: MemberRecord['events'] }[] = []
  for (const e of r.value?.events ?? []) {
    const m = month(e.startsAt)
    if (groups.at(-1)?.month !== m) groups.push({ month: m, events: [] })
    groups.at(-1)!.events.push(e)
  }
  return groups
})
const kinds = computed(() => {
  const n = new Map<string, number>()
  for (const e of r.value?.events ?? []) n.set(e.kind || 'Other', (n.get(e.kind || 'Other') ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])
})
const facts = computed(() => (r.value ? [r.value.group, whole.value ? '' : range.value.label, r.value.member.membershipNumber ? `Membership no. ${r.value.member.membershipNumber}` : '', r.value.member.scoutingSince ? `In Scouting since ${r.value.member.scoutingSince}` : '', `As of ${day(new Date().toISOString())}`].filter(Boolean) : []))
const print = () => window.print()
</script>

<template>
  <p class="no-print"><RouterLink :to="`/members/${id}`">← Back</RouterLink></p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <div v-if="r" class="record">
    <UiPageHeading :title="`${whole ? 'Scouting record' : 'Year in review'}: ${r.member.name}`">
      <select v-model.number="picked" class="ui-input no-print short" aria-label="Which dates"><option v-for="(c, i) in choices" :key="i" :value="i">{{ c.label }}</option></select>
      <UiButton class="no-print" @click="print">Print</UiButton>
    </UiPageHeading>
    <p class="quiet">{{ facts.join(' · ') }}</p>

    <div class="stat-row">
      <div><strong>{{ r.counts.events }}</strong> {{ r.counts.events === 1 ? 'event' : 'events' }}</div>
      <div><strong>{{ r.counts.nights }}</strong> {{ r.counts.nights === 1 ? 'night' : 'nights' }} at camp</div>
      <div><strong>{{ r.counts.hikes }}</strong> {{ r.counts.hikes === 1 ? 'hike' : 'hikes' }}</div>
      <div><strong>{{ r.counts.serviceHours }}</strong> service hours</div>
      <div><strong>{{ r.awards.length }}</strong> {{ r.awards.length === 1 ? 'badge' : 'badges' }} earned</div>
      <div v-if="!whole"><strong>{{ r.counts.signedOff }}</strong> requirements signed off</div>
      <div v-else><strong>{{ r.totals.stages }}</strong> outdoor skill stages</div>
    </div>
    <p v-if="!whole" class="quiet small">In all: {{ r.totals.stages }} outdoor skill stages · {{ r.totals.nights }} nights at camp · {{ r.totals.hikes }} hikes · {{ r.totals.serviceHours }} service hours</p>

    <section v-if="whole && r.stays.length" aria-label="Sections">
      <h2>Sections</h2>
      <table><tbody>
        <tr v-for="(s, i) in r.stays" :key="i"><td>{{ s.section }}</td><td>{{ ROLE_LABELS[s.role as keyof typeof ROLE_LABELS] ?? s.role }}</td><td>{{ s.joinedOn ?? '' }}<template v-if="s.joinedOn || s.leftOn"> – </template>{{ s.leftOn ?? (s.status === 'active' ? 'now' : '') }}</td><td>{{ STATUS_LABELS[s.status as keyof typeof STATUS_LABELS] ?? s.status }}</td></tr>
      </tbody></table>
    </section>

    <section v-if="r.awards.length" aria-label="Badges earned">
      <h2>Badges earned</h2>
      <div class="badge-grid">
        <div v-for="b in r.awards" :key="b.badgeId" class="badge-tile">
          <img v-if="b.hasImage" :src="`/api/badges/${b.badgeId}/image`" alt="" width="48" height="48" loading="lazy" /><span v-else class="no-image" aria-hidden="true"></span>
          <span>{{ b.name }}<small class="quiet">{{ day(b.at) }}</small></span>
        </div>
      </div>
    </section>

    <section v-if="r.oas.length" aria-label="Outdoor Adventure Skills">
      <h2>Outdoor Adventure Skills <span class="quiet small">as of now</span></h2>
      <table class="oas-progress"><tbody>
        <tr v-for="s in r.oas" :key="s.skill"><th scope="row">{{ s.skill.replace(/ Skills$/, '') }}</th>
          <td class="pips" :aria-label="`Stage ${s.stage} of 9`"><span v-for="n in 9" :key="n" class="pip" :class="{ on: n <= s.stage }" aria-hidden="true"></span></td><td>Stage {{ s.stage }}</td></tr>
      </tbody></table>
    </section>

    <section v-if="whole && r.underWay.length" aria-label="Badges under way">
      <h2>Under way</h2>
      <table><tbody>
        <tr v-for="b in r.underWay" :key="b.name"><td>{{ b.name }}</td><td>{{ b.done }} of {{ b.total }}</td><td class="quiet small">Signed off: {{ b.signed.join(', ') }}</td></tr>
      </tbody></table>
    </section>

    <section v-if="r.events.length" aria-label="Adventures">
      <h2>{{ whole ? 'Everything they came to' : 'The year\'s adventures' }}</h2>
      <p v-if="kinds.length" class="quiet">{{ kinds.map(([k, n]) => `${n} ${k.toLowerCase()}${n === 1 ? '' : 's'}`).join(' · ') }}</p>
      <template v-for="g in months" :key="g.month">
        <h3>{{ g.month }}</h3>
        <ul class="events">
          <li v-for="e in g.events" :key="e.id">
            <RouterLink :to="`/events/${e.id}`" class="event-title">{{ e.title }}</RouterLink>
            <div class="quiet">{{ when(e.startsAt, e.endsAt, e.allDay) }}<template v-if="e.location"> · {{ e.location }}</template><template v-if="e.nights"> · {{ e.nights }} {{ e.nights === 1 ? 'night' : 'nights' }}</template></div>
            <div v-if="e.badges.length" class="small">Worked on {{ e.badges.join(', ') }}</div>
            <div v-if="e.said" class="small">“{{ e.said }}”</div>
          </li>
        </ul>
      </template>
    </section>
    <p v-else class="quiet">Nothing recorded in these dates.</p>
  </div>
</template>
