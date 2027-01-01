<script setup lang="ts">
import { UiButton, UiDialog, UiField, UiInput, UiNotice, UiPageHeading, UiTag, UiTextarea } from '../ui'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { EventDetail } from 'shared'
import EventShifts from '../components/EventShifts.vue'
import { api, problemText } from '../api'
import { markup } from '../lib/markup'
import { FORM_STATUS_LABELS, LED_BY, PROGRAM_AREAS, type Answer, type ConsentList, type EventFees, type EventSignoffs } from 'shared'
import { useSession } from '../stores/session'
import { day, dayKey, dollars, money, toCents, when } from '../lib/dates'
import PaymentForm from '../components/PaymentForm.vue'
import EventFiles from '../components/EventFiles.vue'
import AnswerButtons from '../components/AnswerButtons.vue'
import { toast } from '../lib/toast'

const props = defineProps<{ id: number }>()
const event = ref<EventDetail | null>(null)
const RISK_WORD = { green: 'Green', yellow: 'Yellow', red: 'Red' } as const
const RISK_TONE = { green: 'ok', yellow: 'warn', red: 'problem' } as const
const problem = ref('')
const busy = ref(false)
const load = async () => {
  try {
    event.value = await api.event(props.id)
  } catch (e) {
    problem.value = problemText(e)
  }
}
const route = useRoute()
const router = useRouter()
const answered = ref('')
// From an invitation email: /events/12?answer=yes answers for the family's own, then drops the query.
onMounted(async () => {
  await load()
  // From the home page's "How did it go?": straight to the review.
  if (route.hash === '#review') setTimeout(() => document.getElementById('review')?.scrollIntoView({ block: 'start' }), 50)
  const a = route.query.answer
  if (a !== 'yes' && a !== 'no' && a !== 'maybe') return
  void router.replace({ query: {} })
  const e = event.value
  if (!e || !e.may.answer || !e.mine.length || new Date(e.endsAt ?? e.startsAt).getTime() < Date.now()) return
  try {
    for (const m of e.mine) await api.answer(props.id, m.memberId, { answer: a })
    answered.value = `${{ yes: 'Going', maybe: 'Maybe', no: 'Not going' }[a]}: ${e.mine.map((m) => m.firstName).join(' and ')}.`
    toast(`Answer saved. ${answered.value}`)
    await load()
  } catch (err) {
    problem.value = problemText(err)
  }
})

// Fees, for leaders with "money".
const session = useSession()
// Telling someone outside the group about the event, by email.
const sharing = ref(false)
const shareTo = ref('')
const shareNote = ref('')
const shareBusy = ref(false)
const shareProblem = ref('')
async function share() {
  const emails = shareTo.value.split(/[\s,;]+/).filter(Boolean)
  if (!emails.length) return (shareProblem.value = 'Give at least one email address.')
  if (emails.length > 10) return (shareProblem.value = 'Ten addresses at most at a time.')
  shareBusy.value = true; shareProblem.value = ''
  try {
    const r = await api.shareEvent(event.value!.id, { emails, note: shareNote.value })
    if (r.held.length) shareProblem.value = `${r.sent.length ? `Sent to ${r.sent.join(', ')}. ` : ''}Not sent to ${r.held.join(', ')}: email is not yet open to addresses outside the pilot list (IT setup).`
    else { toast(`Sent to ${r.sent.length === 1 ? r.sent[0] : `${r.sent.length} people`}.`); sharing.value = false; shareTo.value = ''; shareNote.value = '' }
  } catch (e) { shareProblem.value = problemText(e) }
  shareBusy.value = false
}
const fees = ref<EventFees | null>(null)
const paying = ref<number | null>(null)
const pricing = ref<number | null>(null)
const priceTyped = ref('')
const formStatus = ref<string | null | undefined>(undefined)
/** What a draft still needs before it can be submitted. */
const formMissing = ref<string[]>([])
/** What of the emergency response plan is in, said in a line on the Paperwork card. */
const planParts = computed(() => {
  const e = event.value
  if (!e) return []
  return [e.hospital && 'hospital', e.risks.length && `${e.risks.length} ${e.risks.length === 1 ? 'risk' : 'risks'}`, (e.firstAiders || e.firstAidersGoing) && 'first aiders', e.meetingPoint && 'meeting point', e.evacuation && 'evacuation'].filter(Boolean) as string[]
})
const planStarted = computed(() => planParts.value.length > 0)
// A regular meeting needs neither the plan nor the application form, unless it is marked yellow or red risk.
// One already filled in still shows. First aiders who are merely going do not count as a plan.
const routine = computed(() => event.value?.kind === 'Meeting' && event.value.riskTier !== 'yellow' && event.value.riskTier !== 'red')
const showPlan = computed(() => {
  const e = event.value
  return !!e?.may.edit && (!routine.value || !!(e.hospital || e.risks.length || e.firstAiders || e.meetingPoint || e.evacuation))
})
const showForm = computed(() => formStatus.value !== undefined && (!routine.value || !!formStatus.value))
const showContacts = computed(() => !!event.value?.people && session.may('private'))
// The camp plan is offered where there is one, and on camps and anything overnight: to leaders to start it, to scouts to suggest.
const showCamp = computed(() => {
  const e = event.value
  if (!e || e.noAttendance) return false
  if (e.campBlocks > 0) return true
  const camp = ['Camp', 'Paddle Expedition'].includes(e.kind) || e.nights > 0 || (!!e.endsAt && dayKey(e.endsAt) !== dayKey(e.startsAt))
  return camp && (e.may.edit || session.me?.role === 'youth')
})
const planStatus = computed(() => (planStarted.value ? `In so far: ${planParts.value.join(', ')}.${event.value?.hospital ? '' : ' No hospital yet.'}` : 'Not started'))
onMounted(async () => {
  if (!session.seesForms) return
  const form = await api.form(props.id).catch(() => null)
  formStatus.value = form?.form?.status ?? null
  formMissing.value = form?.missing ?? []
})
const consents = ref<ConsentList | null>(null)
onMounted(async () => {
  consents.value = await api.consents(props.id).catch(() => null)
})
const consentPeople = computed(() => (consents.value?.people ?? []).filter((p) => !session.seesRoster || p.going || p.signed))
const loadFees = async () => {
  if (session.handlesMoney) fees.value = await api.eventFees(props.id).catch(() => null)
}
onMounted(loadFees)
async function savePrice(memberId: number) {
  const c = toCents(priceTyped.value)
  try {
    if (Number.isNaN(c)) await api.resetPrice(props.id, memberId)
    else await api.setPrice(props.id, memberId, c)
    pricing.value = null
    await loadFees()
  } catch (e) {
    problem.value = problemText(e)
  }
}

async function answer(memberId: number, a: 'yes' | 'no' | 'maybe' | null, guests?: number) {
  busy.value = true
  problem.value = ''
  try {
    await api.answer(props.id, memberId, { answer: a, ...(guests !== undefined ? { guests } : {}) })
    await load()
    toast(a ? `Saved: ${ANSWER[a]}.` : 'Answer removed.')
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}

// Taking attendance: a checklist of the roll, saved as a whole.
const roll = ref<Awaited<ReturnType<typeof api.roll>> | null>(null)
const ticked = ref(new Set<number>())
async function takeAttendance() {
  roll.value = await api.roll(props.id)
  ticked.value = new Set(roll.value.filter((r) => r.attended).map((r) => r.memberId))
}
function tick(id: number) {
  const next = new Set(ticked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  ticked.value = next
}
// Bulk sign-off: the event's requirements for the youth who came.
const bulk = ref<EventSignoffs | null>(null)
const bulkReqs = ref(new Set<string>())
const bulkPeople = ref(new Set<number>())
const bulkNotes = ref('')
const bulkResult = ref('')
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })
const came = computed(() => (event.value?.people ?? []).filter((p) => p.attended && p.kind === 'youth'))
const started = computed(() => !!event.value && new Date(event.value.startsAt).getTime() <= Date.now() && event.value.status !== 'cancelled')
async function openBulk() {
  bulkResult.value = ''
  bulk.value = await api.eventSignoffs(props.id)
  bulkReqs.value = new Set()
  bulkPeople.value = new Set(came.value.map((p) => p.memberId))
}
const toggle = <T,>(set: Set<T>, v: T) => {
  const next = new Set(set)
  if (next.has(v)) next.delete(v)
  else next.add(v)
  return next
}
const hasIt = (memberId: number, reqId: string) => !!bulk.value?.done.some(([m, r]) => m === memberId && r === reqId)
const alreadyFor = (reqId: string) => came.value.filter((p) => hasIt(p.memberId, reqId)).length
// By badge, without what every youth who came already has.
const bulkBadges = computed(() => {
  const by = new Map<string, { badgeId: string; badgeName: string; reqs: EventSignoffs['requirements'] }>()
  for (const r of bulk.value?.requirements ?? []) {
    if (r.tally || alreadyFor(r.id) === came.value.length) continue
    const b = by.get(r.badgeId) ?? { badgeId: r.badgeId, badgeName: r.badgeName, reqs: [] }
    b.reqs.push(r)
    by.set(r.badgeId, b)
  }
  return [...by.values()]
})
const newCount = computed(() => [...bulkReqs.value].reduce((n, r) => n + [...bulkPeople.value].filter((m) => !hasIt(m, r)).length, 0))
const picked = (b: { reqs: { id: string }[] }) => b.reqs.filter((r) => bulkReqs.value.has(r.id)).length
// [[badge:id|Stage 3]] and [badge:id] in requirement text, as plain words.
const plain = (text: string) => text.replace(/\[\[?badge:[^\]|]*\|?([^\]]*)\]\]?/g, '$1')
async function signOffBulk() {
  busy.value = true
  problem.value = ''
  try {
    const r = await api.signOffEvent(props.id, { requirementIds: [...bulkReqs.value], memberIds: [...bulkPeople.value], notes: bulkNotes.value })
    bulkResult.value = r.already ? `Signed off ${r.signed}. ${r.already} already were.` : `Signed off ${r.signed}.`
    bulk.value = null
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}

async function saveAttendance() {
  busy.value = true
  try {
    await api.attendance(props.id, [...ticked.value])
    roll.value = null
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
const ANSWER = { yes: 'Going', no: 'Not going', maybe: 'Maybe' } as const
// A leader answers for anyone: changing an answer in the list, or adding someone who has not answered.
const everyone = ref<{ id: number; name: string; kind: string }[]>([])
const adding = ref({ memberId: 0, answer: 'yes' as Answer })
async function startAdding() {
  const all = await api.members()
  everyone.value = all.filter((m) => m.status === 'active' && (event.value?.leadersOnly || event.value?.adultsOnly ? m.kind !== 'youth' : true)).map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`.trim(), kind: m.kind }))
}
const notYet = computed(() => everyone.value.filter((m) => !(event.value?.people ?? []).some((p) => p.memberId === m.id && p.answer)))
async function addAnswer() {
  if (!adding.value.memberId) return
  await answer(adding.value.memberId, adding.value.answer)
  adding.value.memberId = 0
}
const ended = computed(() => !!event.value && new Date(event.value.endsAt ?? event.value.startsAt).getTime() < Date.now())
const groups = computed(() => {
  const people = event.value?.people ?? []
  const youth = people.filter((p) => p.kind === 'youth')
  const others = people.filter((p) => p.kind !== 'youth')
  return [{ title: 'Youth', people: youth }, { title: event.value?.leadersOnly || event.value?.adultsOnly ? 'Who has answered' : 'Leaders and others', people: others }].filter((g) => g.people.length)
})
// The plan, and the review once it has started.
const areaNames = computed(() => PROGRAM_AREAS.filter((a) => event.value?.areas.includes(a.id)).map((a) => a.name))
const ledBy = computed(() => { const e = event.value; return e?.ledBy ? LED_BY[e.ledBy as keyof typeof LED_BY] + (e.lead ? ` · ${e.lead}` : '') : e?.lead ?? '' })
const troopReview = ref<string | null>(null)
const mine = ref<Record<number, { rating: number; wentWell: string; change: string }>>({})
const reviewSaved = ref('')
const FACES = ['', 'Not good', 'Meh', 'OK', 'Good', 'Great']
const mineFor = (m: { memberId: number; rating: number | null; wentWell: string; change: string }) => (mine.value[m.memberId] ??= { rating: m.rating ?? 0, wentWell: m.wentWell, change: m.change })
async function saveTroopReview() {
  busy.value = true
  problem.value = ''
  try {
    await api.saveTroopReview(props.id, troopReview.value ?? '')
    troopReview.value = null
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
async function saveMine(memberId: number, firstName: string) {
  const r = mine.value[memberId]
  if (!r?.rating) return
  busy.value = true
  problem.value = ''
  try {
    await api.saveScoutReview(props.id, memberId, r)
    reviewSaved.value = `Thanks${session.me?.role === 'youth' ? '' : `, ${firstName}'s review is in`}. You can change it any time.`
    await load()
    void session.load()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
const some = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '')
const adds = computed(() => event.value && [some(event.value.nights, 'night at camp', 'nights at camp'), some(event.value.hikes, 'hike', 'hikes'), some(event.value.serviceHours, 'service hour', 'service hours')].filter(Boolean).join(' · '))
const badges = computed(() => {
  const by = new Map<string, { badgeId: string; badgeName: string; codes: string[] }>()
  for (const r of event.value?.requirements ?? []) {
    const b = by.get(r.badgeId) ?? { badgeId: r.badgeId, badgeName: r.badgeName, codes: [] }
    b.codes.push(r.code)
    by.set(r.badgeId, b)
  }
  return [...by.values()]
})
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <UiNotice v-if="answered" tone="ok">{{ answered }}</UiNotice>
  <template v-if="event">
    <UiPageHeading :title="event.title" :back="{ to: '/calendar', label: 'Calendar' }">
      <template #tags><UiTag v-if="event.status !== 'scheduled'" :tone="event.status === 'cancelled' ? 'neutral' : 'warn'">{{ event.status === 'cancelled' ? 'Cancelled' : 'Tentative' }}</UiTag><UiTag v-if="event.leadersOnly">Leaders only</UiTag><UiTag v-if="event.riskTier && event.may.edit" :tone="RISK_TONE[event.riskTier]">{{ RISK_WORD[event.riskTier] }} risk</UiTag></template>
      <UiButton v-if="session.sendsMessages && event.signupsOpen && !ended" variant="soft" :to="`/messages/new?event=${event.id}&invite=1`">Invite</UiButton>
      <UiButton v-if="session.sendsMessages" variant="soft" :to="`/messages/new?event=${event.id}`">Message</UiButton>
      <UiButton v-if="event.may.edit" :to="`/events/${event.id}/edit`">Edit</UiButton>
    </UiPageHeading>
    <p class="event-links no-print">
      <a :href="`/api/events/${event.id}/calendar.ics`">Add to my calendar</a>
      <RouterLink v-if="event.people" :to="`/events/${event.id}/sheet`">Print who's going</RouterLink>
      <RouterLink v-if="event.may.edit" :to="`/events/new?from=${event.id}`">Duplicate</RouterLink>
      <UiButton v-if="session.schedules && !event.leadersOnly" variant="link" @click="sharing = true">Share by email</UiButton>
    </p>
    <UiDialog v-model:open="sharing" title="Share by email">
      <p class="quiet">For someone outside the group: they get what it is, when and where, the description and a calendar file. Nothing about who is going, and no way into the tracker.</p>
      <UiNotice v-if="shareProblem" tone="problem">{{ shareProblem }}</UiNotice>
      <UiInput v-model="shareTo" label="Email addresses" placeholder="one@example.com, two@example.com" />
      <UiTextarea v-model="shareNote" :rows="3" maxlength="1000" label="A note from you" :required="false" />
      <template #actions>
        <UiButton variant="soft" @click="sharing = false">Cancel</UiButton>
        <UiButton :busy="shareBusy" @click="share">Send</UiButton>
      </template>
    </UiDialog>
    <dl class="facts">
      <dt>When</dt><dd>{{ when(event.startsAt, event.endsAt, event.allDay) }}</dd>
      <template v-if="event.location"><dt>Where</dt><dd>{{ event.location }}</dd></template>
      <template v-if="event.forSections.length > 1"><dt>Sections</dt><dd>{{ event.forSections.map((x) => x.name).join(' · ') }} <span class="quiet">({{ event.forSections[0]!.name }} runs it)</span></dd></template>
      <template v-if="event.kind"><dt>Kind</dt><dd>{{ event.kind }}</dd></template>
      <template v-if="event.leadersOnly && event.costLeaderCents"><dt>Cost</dt><dd>${{ money(event.costLeaderCents) }}</dd></template>
      <template v-else-if="event.costYouthCents"><dt>Cost</dt><dd>${{ money(event.costYouthCents) }}<template v-if="event.costLeaderCents && event.costLeaderCents !== event.costYouthCents"> (leaders ${{ money(event.costLeaderCents) }})</template></dd></template>
      <template v-for="c in event.sectionCosts" :key="c.sectionId"><dt>Cost, {{ event.forSections.find((x) => x.id === c.sectionId)?.name }}</dt><dd>{{ (event.leadersOnly || event.adultsOnly ? c.leaderCents : c.youthCents) ? '$' + money(event.leadersOnly || event.adultsOnly ? c.leaderCents : c.youthCents) : 'Nothing' }}<template v-if="!event.leadersOnly && !event.adultsOnly && c.leaderCents && c.leaderCents !== c.youthCents"> (leaders ${{ money(c.leaderCents) }})</template></dd></template>
      <template v-if="areaNames.length"><dt>Program Areas</dt><dd>{{ areaNames.join(' · ') }}</dd></template>
      <template v-if="ledBy"><dt>Planned by</dt><dd>{{ ledBy }}</dd></template>
      <template v-if="event.aims"><dt>Aim</dt><dd>{{ event.aims }}</dd></template>
      <template v-if="adds && !event.leadersOnly && !event.adultsOnly"><dt>Counts as</dt><dd>{{ adds }} <span class="quiet">for each youth who comes</span></dd></template>
      <template v-for="m in event.mine" :key="m.memberId">
        <dt>{{ session.me?.role === 'youth' ? 'You' : m.firstName }}</dt>
        <dd>
          <AnswerButtons v-if="event.may.answer && !ended" :answer="m.answer" :name="m.firstName" :disabled="busy" @pick="answer(m.memberId, $event)" />
          <label v-if="event.may.answer && !ended && event.guestsAllowed && m.answer === 'yes'" class="guests">Guests
            <select class="ui-input" :value="m.guests" :disabled="busy" :aria-label="`Guests coming with ${m.firstName}`" @change="answer(m.memberId, 'yes', Number(($event.target as HTMLSelectElement).value))"><option v-for="n in 11" :key="n" :value="n - 1">{{ n - 1 }}</option></select>
            <span v-if="event.costGuestCents" class="quiet small">{{ dollars(event.costGuestCents) }} each</span>
          </label>
          <span v-else-if="m.guests && m.answer === 'yes'" class="quiet"> +{{ m.guests }} {{ m.guests === 1 ? 'guest' : 'guests' }}</span>
          <template v-else-if="!(event.may.answer && !ended)">{{ ended ? (m.attended ? 'Came' : 'Did not come') : m.answer ? ANSWER[m.answer] : 'No answer yet' }}</template>
        </dd>
      </template>
    </dl>
    <EventFiles :event-id="event.id" />
    <section v-if="!event.noAttendance && (showPlan || showForm || showContacts)" aria-label="Paperwork" class="paperwork no-print">
      <h2>Paperwork</h2>
      <UiNotice v-if="event.may.edit && (event.riskTier === 'yellow' || event.riskTier === 'red') && !formStatus" tone="warn">This is a {{ RISK_WORD[event.riskTier].toLowerCase() }} risk event: it needs an Adventure Application Form and an emergency response plan before it goes ahead.</UiNotice>
      <div v-if="showPlan" class="paper">
        <div><strong>Emergency response plan</strong><div class="quiet small">{{ planStatus }}</div></div>
        <UiButton variant="soft" :to="`/events/${event.id}/plan`">{{ planStarted ? 'Open' : 'Fill in' }}</UiButton>
      </div>
      <div v-if="showForm" class="paper">
        <div><strong>Adventure Application Form</strong><div class="quiet small">{{ formStatus ? FORM_STATUS_LABELS[formStatus as keyof typeof FORM_STATUS_LABELS] : 'Not started' }}<template v-if="formMissing.length"> · still needed: {{ formMissing.join(', ') }}</template><template v-else-if="formStatus === 'draft' && event.may.edit"> · ready to submit</template></div></div>
        <UiButton variant="soft" v-if="formStatus || event.may.edit" :to="`/events/${event.id}/form`">{{ formStatus ? 'Open' : 'Start' }}</UiButton>
      </div>
      <p v-if="showContacts" class="small"><RouterLink :to="`/events/${event.id}/emergency`">Contacts and health details of those going</RouterLink></p>
    </section>
    <section v-if="showCamp" aria-label="Camp plan" class="paperwork no-print">
      <h2>Camp plan</h2>
      <div class="paper">
        <div><strong>Timetable, duties, menu and what to bring</strong><div class="quiet small">{{ event.campBlocks ? `${event.campBlocks} on the timetable` : 'Not started' }}<template v-if="event.campSuggested"> · {{ event.campSuggested }} {{ event.campSuggested === 1 ? 'suggestion' : 'suggestions' }} from scouts{{ event.may.edit ? ' to look at' : '' }}</template></div></div>
        <UiButton variant="soft" :to="`/events/${event.id}/camp`">{{ event.campBlocks || event.campSuggested ? 'Open' : event.may.edit ? 'Start' : 'Suggest' }}</UiButton>
      </div>
    </section>
    <section v-if="consents?.needed && consentPeople.length" aria-label="Consent forms" class="consents">
      <h2>Consent forms <span v-if="session.seesRoster" class="count">{{ consentPeople.filter((p) => p.signed).length }} of {{ consentPeople.length }} signed</span></h2>
      <ul class="plain-list">
        <li v-for="p in consentPeople" :key="p.memberId">
          <template v-if="!session.seesRoster">
            {{ p.firstName }}:
            <RouterLink :to="`/events/${event.id}/consent/${p.memberId}`">{{ p.signed ? `signed ${day(p.signed.at)}` : 'Sign the consent form' }}</RouterLink>
          </template>
          <template v-else>
            <RouterLink v-if="p.signed && session.may('private')" :to="`/events/${event.id}/consent/${p.memberId}`">{{ p.firstName }} {{ p.lastName }}</RouterLink>
            <template v-else>{{ p.firstName }} {{ p.lastName }}</template>
            <span class="quiet small"> · {{ p.signed ? `signed ${day(p.signed.at)}, ${p.signed.by}` : 'not signed' }}</span>
          </template>
        </li>
      </ul>
    </section>
    <div v-if="event.description" class="prose description" v-html="markup(event.description)" />
    <details v-if="event.leaderNotes" class="resources">
      <summary>Leader notes</summary>
      <div class="prose" v-html="markup(event.leaderNotes)" />
    </details>
    <section v-if="badges.length" aria-label="Badge work">
      <h2>Badge work</h2>
      <ul class="plain-list">
        <li v-for="b in badges" :key="b.badgeId"><RouterLink :to="`/badges/${b.badgeId}`">{{ b.badgeName }}</RouterLink> <span class="quiet">{{ b.codes.join(', ') }}</span></li>
      </ul>
      <p v-if="bulkResult" class="quiet" role="status">{{ bulkResult }}</p>
      <div v-if="event.may.signOff && started && came.length && !bulk" class="row"><UiButton variant="soft" @click="openBulk">Sign off for those who came</UiButton></div>
      <div v-if="bulk" class="bulk">
        <h3>Requirements</h3>
        <p v-if="!bulkBadges.length" class="quiet">Everyone who came has all of it.</p>
        <details v-for="b in bulkBadges" :key="b.badgeId" class="bulk-badge">
          <summary>{{ b.badgeName }} <span class="count">{{ picked(b) ? `${picked(b)} of ${b.reqs.length}` : b.reqs.length }}</span></summary>
          <ul class="plain-checks">
            <li v-for="r in b.reqs" :key="r.id">
              <label class="check"><input type="checkbox" :checked="bulkReqs.has(r.id)" @change="bulkReqs = toggle(bulkReqs, r.id)" />
                <span><strong>{{ r.code }}</strong> {{ plain(r.text) }}
                  <span v-if="alreadyFor(r.id)" class="quiet small"> · {{ alreadyFor(r.id) }} of {{ came.length }} already</span></span></label>
            </li>
          </ul>
        </details>
        <h3>Youth who came</h3>
        <ul class="roll">
          <li v-for="p in came" :key="p.memberId">
            <label class="ui-check"><input type="checkbox" :checked="bulkPeople.has(p.memberId)" @change="bulkPeople = toggle(bulkPeople, p.memberId)" /><span>{{ p.firstName }} {{ p.lastName }}</span></label>
          </li>
        </ul>
        <UiInput v-model="bulkNotes" maxlength="500" label="Note" :required="false" />
        <div class="row">
          <UiButton :disabled="busy || !newCount" @click="signOffBulk">Sign off {{ newCount || '' }}</UiButton>
          <UiButton variant="link" @click="bulk = null">Cancel</UiButton>
        </div>
      </div>
    </section>
    <section v-if="event.myReviews.length" id="review" aria-label="How did it go?">
      <h2>How did it go?</h2>
      <p v-if="reviewSaved" class="saved" role="status">{{ reviewSaved }}</p>
      <form v-for="m in event.myReviews" :key="m.memberId" class="task-card review-form" @submit.prevent="saveMine(m.memberId, m.firstName)">
        <strong v-if="event.myReviews.length > 1 || session.me?.role !== 'youth'">{{ m.firstName }}</strong>
        <div class="choices faces" role="radiogroup" :aria-label="`${m.firstName}: how was it?`">
          <button v-for="n in 5" :key="n" type="button" class="choice" role="radio" :aria-checked="mineFor(m).rating === n" :aria-pressed="mineFor(m).rating === n" @click="mineFor(m).rating = n">{{ FACES[n] }}</button>
        </div>
        <UiInput v-model="mineFor(m).wentWell" maxlength="500" label="What went well?" :required="false" />
        <UiInput v-model="mineFor(m).change" maxlength="500" label="What would you change next time?" :required="false" />
        <div class="row"><UiButton type="submit" :disabled="busy || !mineFor(m).rating">{{ m.rating ? 'Save changes' : 'Send' }}</UiButton></div>
      </form>
    </section>
    <section v-if="event.may.review || event.review || event.reviews?.length" aria-label="Review">
      <h2 v-if="event.review || event.reviews?.length || troopReview !== null">Review</h2>
      <template v-if="troopReview === null">
        <div v-if="event.review" class="prose"><p class="pre">{{ event.review.text }}</p><p class="quiet small">{{ event.review.by }}<template v-if="event.review.at">, {{ day(event.review.at) }}</template></p></div>
        <div v-if="event.may.review" class="row no-print"><UiButton variant="soft" :class="{ small: !event.review }" @click="troopReview = event.review?.text ?? ''">{{ event.review ? 'Change the review' : 'Write the troop review' }}</UiButton></div>
      </template>
      <form v-else class="form" @submit.prevent="saveTroopReview">
        <UiTextarea v-model="troopReview" :rows="5" maxlength="4000" :label="`${session.names.unit} review`" :required="false" />
        <div class="row"><UiButton type="submit" :disabled="busy">Save</UiButton><UiButton variant="link" @click="troopReview = null">Cancel</UiButton></div>
      </form>
      <template v-if="event.reviews?.length">
        <h3>From the {{ session.words.youth }}s <span class="count">{{ event.reviews.length }}</span></h3>
        <ul class="plain-list scout-reviews">
          <li v-for="r in event.reviews" :key="r.memberId"><strong>{{ r.name }}</strong> <UiTag>{{ FACES[r.rating] }}</UiTag>
            <div v-if="r.wentWell">Went well: {{ r.wentWell }}</div><div v-if="r.change">Next time: {{ r.change }}</div></li>
        </ul>
      </template>
    </section>
    <EventShifts v-if="!event.noAttendance" :event-id="event.id" :starts-at="event.startsAt" :ends-at="event.endsAt" :sections="event.forSections.length > 1 ? event.forSections : undefined" />
    <div v-if="(event.may.door || event.may.attendance) && !roll" class="row no-print">
      <UiButton v-if="event.may.door" :to="`/events/${event.id}/door`">Sign in and out</UiButton>
      <UiButton v-if="event.may.attendance" variant="soft" @click="takeAttendance">Edit who came</UiButton>
    </div>
    <section v-if="roll" aria-label="Attendance">
      <h2>Attendance <span class="count">{{ ticked.size }} here</span></h2>
      <ul class="roll">
        <li v-for="r in roll" :key="r.memberId">
          <label class="check"><input type="checkbox" :checked="ticked.has(r.memberId)" @change="tick(r.memberId)" /> {{ r.firstName }} {{ r.lastName }}
            <span v-if="r.answer" class="quiet small">{{ ANSWER[r.answer as Answer] }}</span><UiTag v-if="r.kind !== 'youth'">Leader</UiTag></label>
        </li>
      </ul>
      <div class="row">
        <UiButton :busy="busy" @click="saveAttendance">Save attendance</UiButton>
        <UiButton variant="link" @click="roll = null">Cancel</UiButton>
      </div>
    </section>
    <section v-if="fees && fees.people.length" aria-label="Fees">
      <h2>Fees <span class="count">{{ dollars(fees.people.reduce((n, p) => n + p.paidCents, 0)) }} of {{ dollars(fees.people.reduce((n, p) => n + p.owedCents, 0)) }} paid</span></h2>
      <table class="fees-table">
        <thead><tr><th></th><th class="num">Cost</th><th class="num">Paid</th><th class="num">Owing</th><th></th></tr></thead>
        <tbody>
          <template v-for="p in fees.people" :key="p.memberId">
            <tr>
              <td><RouterLink :to="`/members/${p.memberId}`">{{ p.firstName }} {{ p.lastName }}</RouterLink></td>
              <td class="num">
                <form v-if="pricing === p.memberId" class="inline" @submit.prevent="savePrice(p.memberId)">
                  <input v-model="priceTyped" type="number" min="0" step="0.01" class="ui-input short" aria-label="Price" placeholder="event price" />
                  <UiButton type="submit">Set</UiButton>
                </form>
                <UiButton v-else variant="link" :title="p.priceCents !== null ? 'Own price' : 'Change price'"
                  @click="pricing = p.memberId; priceTyped = p.priceCents !== null ? String(p.priceCents / 100) : ''">{{ dollars(p.owedCents) }}{{ p.priceCents !== null ? ' *' : '' }}</UiButton>
              </td>
              <td class="num">{{ dollars(p.paidCents) }}</td>
              <td class="num">{{ p.owedCents - p.paidCents ? dollars(p.owedCents - p.paidCents) : '' }}</td>
              <td><UiButton v-if="paying !== p.memberId" variant="link" @click="paying = p.memberId">Record payment</UiButton></td>
            </tr>
            <tr v-if="paying === p.memberId">
              <td colspan="5">
                <PaymentForm :member-id="p.memberId" :events="[]" :event-id="id" :amount-cents="p.owedCents - p.paidCents"
                  @saved="paying = null; loadFees()" @cancel="paying = null" />
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </section>
    <section v-if="session.seesRoster && event.people && !roll" aria-label="Answer for someone">
      <div v-if="!everyone.length" class="row"><UiButton variant="soft" @click="startAdding">Answer for someone</UiButton></div>
      <form v-else class="row" @submit.prevent="addAnswer">
        <UiField v-slot="fl" label="Person"><select :id="fl.id" class="ui-input" v-model.number="adding.memberId"><option :value="0" disabled>Choose…</option><option v-for="m in notYet" :key="m.id" :value="m.id">{{ m.name }}</option></select></UiField>
        <UiField v-slot="fl" label="Answer"><select :id="fl.id" class="ui-input" v-model="adding.answer"><option value="yes">Going</option><option value="maybe">Maybe</option><option value="no">Not going</option></select></UiField>
        <UiButton type="submit" :disabled="busy || !adding.memberId">Save</UiButton>
      </form>
    </section>
    <section v-for="g in roll ? [] : groups" :key="g.title" :aria-label="g.title">
      <h2>{{ g.title }} <span class="count">{{ ended ? `${g.people.filter((p) => p.attended).length} came` : `${g.people.filter((p) => p.answer === 'yes').length} going` }}</span></h2>
      <table class="answers">
        <tbody>
          <tr v-for="p in g.people" :key="p.memberId">
            <td><RouterLink :to="`/members/${p.memberId}`">{{ p.firstName }} {{ p.lastName }}</RouterLink></td>
            <td>
              <select class="ui-input" v-if="session.seesRoster" :value="p.answer ?? ''" :disabled="busy" :aria-label="`Answer for ${p.firstName} ${p.lastName}`" @change="answer(p.memberId, (($event.target as HTMLSelectElement).value || null) as Answer | null)">
                <option value="">No answer</option><option value="yes">Going</option><option value="maybe">Maybe</option><option value="no">Not going</option>
              </select>
              <template v-else>{{ p.answer ? ANSWER[p.answer] : '' }}</template><template v-if="p.guests"> +{{ p.guests }}</template>
            </td>
            <td>{{ p.attended ? 'Came' : ended ? '—' : '' }}<div v-if="p.arrivedAt || p.leftAt" class="quiet small">{{ [p.arrivedAt ? `in ${clock(p.arrivedAt)}` : '', p.leftAt ? `out ${clock(p.leftAt)}` : ''].filter(Boolean).join(', ') }}</div></td>
          </tr>
        </tbody>
      </table>
    </section>
  </template>
</template>
