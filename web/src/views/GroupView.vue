<script setup lang="ts">
// The troop at a glance, for the Group Commissioner and the Group Committee: totals and Scouters, never a youth's own record.
import { computed, onMounted, ref } from 'vue'
import type { GroupOverview } from 'shared'
import { api, problemText } from '../api'
import { day, dollars } from '../lib/dates'
import { useSession } from '../stores/session'
import { UiNotice, UiPageHeading, UiTag } from '../ui'

const session = useSession()

const g = ref<GroupOverview | null>(null)
const problem = ref('')
onMounted(async () => {
  try {
    g.value = await api.group()
  } catch (e) {
    problem.value = problemText(e)
  }
})
const STATE = { expired: 'Expired', soon: 'Expires soon', missing: 'Missing' } as const
const FORM: Record<string, string> = { draft: 'Form not submitted', submitted: 'Form waiting for approval', approved: 'Form approved', returned: 'Form sent back' }
const ratio = computed(() => (g.value && g.value.numbers.leaders ? (g.value.numbers.youth / g.value.numbers.leaders).toFixed(1) : '–'))
const per = (youth: number, leaders: number) => (leaders ? `1 Scouter for ${(youth / leaders).toFixed(1)} youth` : youth ? 'no Scouter yet' : '')
</script>

<template>
  <UiPageHeading title="Group overview" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-else-if="g">
    <section aria-label="Numbers">
      <h2>{{ session.section?.name ?? 'The group' }}</h2>
      <div class="figures">
        <div><strong>{{ g.numbers.youth }}</strong><span>youth</span></div>
        <div><strong>{{ g.numbers.leaders }}</strong><span>Scouters</span></div>
        <div><strong>{{ g.numbers.patrols }}</strong><span>{{ session.section?.key === 'group' ? 'small group' : session.words.group }}s</span></div>
        <div><strong>{{ ratio }}</strong><span>youth per Scouter</span></div>
      </div>
    </section>

    <section aria-label="Screening and training">
      <h2>Scouter readiness</h2>
      <p><UiTag :tone="g.lapsing.some((l) => l.state !== 'soon') ? 'problem' : g.lapsing.length ? 'warn' : 'ok'">{{ g.lapsing.length ? `${g.lapsing.length} missing, run out or running out within 60 days` : 'Nothing missing or running out' }}</UiTag></p>
      <p><RouterLink to="/qualifications">Scouter readiness: who is ready, screening and training</RouterLink></p>
    </section>

    <section aria-label="Coming up">
      <h2>Coming up</h2>
      <p v-if="!g.coming.length" class="quiet">Nothing in the next 60 days.</p>
      <table v-else>
        <thead><tr><th>Event</th><th>Going</th><th></th></tr></thead>
        <tbody>
          <tr v-for="e in g.coming" :key="e.eventId">
            <td><RouterLink :to="`/events/${e.eventId}`">{{ e.title }}</RouterLink><div class="quiet small">{{ day(e.startsAt) }}</div></td>
            <td>{{ e.youth }} youth, {{ e.leaders }} Scouters<div class="quiet small">{{ per(e.youth, e.leaders) }}</div></td>
            <td><RouterLink v-if="e.form" :to="`/events/${e.eventId}/form`">{{ FORM[e.form] ?? e.form }}</RouterLink><UiTag v-else-if="e.overnight" tone="problem">No form yet</UiTag></td>
          </tr>
        </tbody>
      </table>
    </section>

    <section aria-label="Attendance">
      <h2>Who came, last 90 days</h2>
      <p v-if="!g.past.length" class="quiet">No attendance taken.</p>
      <table v-else>
        <tbody>
          <tr v-for="e in g.past" :key="e.eventId"><td>{{ e.title }}<div class="quiet small">{{ day(e.startsAt) }}</div></td><td>{{ e.youth }} youth, {{ e.leaders }} Scouters</td></tr>
        </tbody>
      </table>
    </section>

    <section aria-label="Money">
      <h2>Money since {{ day(g.money.since) }}</h2>
      <div class="figures">
        <div><strong>{{ dollars(g.money.chargedCents) }}</strong><span>charged for events</span></div>
        <div><strong>{{ dollars(g.money.receivedCents) }}</strong><span>received</span></div>
        <div><strong>{{ dollars(g.money.owingCents) }}</strong><span>owing now, from {{ g.money.peopleOwing }} {{ g.money.peopleOwing === 1 ? 'person' : 'people' }}</span></div>
      </div>
      <table v-if="g.money.events.length">
        <thead><tr><th>Event</th><th>Charged</th><th>Received for it</th></tr></thead>
        <tbody>
          <tr v-for="e in g.money.events" :key="e.eventId"><td>{{ e.title }}<div class="quiet small">{{ day(e.startsAt) }}</div></td><td>{{ dollars(e.chargedCents) }}</td><td>{{ dollars(e.receivedCents) }}</td></tr>
        </tbody>
      </table>
    </section>

    <section aria-label="Forms decided">
      <h2>Forms decided</h2>
      <p v-if="!g.decisions.length" class="quiet">None yet.</p>
      <table v-else>
        <tbody>
          <tr v-for="d in g.decisions" :key="d.eventId">
            <td><RouterLink :to="`/events/${d.eventId}/form`">{{ d.title }}</RouterLink><div class="quiet small">{{ day(d.startsAt) }}</div></td>
            <td><UiTag :tone="d.status === 'returned' ? 'problem' : 'neutral'">{{ d.status === 'approved' ? 'Approved' : d.status === 'returned' ? 'Sent back' : FORM[d.status] ?? d.status }}</UiTag></td>
            <td>{{ d.mine ? 'You' : d.by }}, {{ day(d.decidedAt) }}<div v-if="d.note" class="quiet small">{{ d.note }}</div></td>
          </tr>
        </tbody>
      </table>
    </section>
  </template>
</template>
