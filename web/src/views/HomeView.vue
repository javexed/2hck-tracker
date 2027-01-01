<script setup lang="ts">
// What to look at now: tasks first, then what is coming up.
import { UiButton, UiCard, UiEmpty, UiMeter, UiNotice, UiPageHeading, UiTag } from '../ui'
import { computed, onMounted, reactive, ref } from 'vue'
import RollNow from '../components/RollNow.vue'
import FamilyProgress from '../components/FamilyProgress.vue'
import { PROPOSAL_STATUS, type Answer, type Home, type MemberProgress } from 'shared'
import { toast } from '../lib/toast'
import { api, problemText } from '../api'
import { day, dollars, today, when } from '../lib/dates'
import { useSession } from '../stores/session'
import AnswerButtons from '../components/AnswerButtons.vue'

const session = useSession()
const home = ref<Home | null>(null)
const problem = ref('')
const busy = ref(false)

// An answered event stays on the page until it is left, showing the answer, so a
// wrong tap can be seen and changed.
const given = reactive<Record<string, Answer>>({})
const asked = ref<Home['answers']>([])
const key = (eventId: number, memberId: number) => `${eventId}:${memberId}`
const answered = (e: Home['answers'][number]) => e.youth.every((y) => given[key(e.eventId, y.memberId)])
const waiting = computed(() => asked.value.filter((e) => !answered(e)).length)

async function load() {
  try {
    const fresh = await api.home()
    const kept = asked.value.filter((e) => e.youth.some((y) => given[key(e.eventId, y.memberId)]))
    const have = new Set(kept.map((e) => e.eventId))
    asked.value = [...kept, ...fresh.answers.filter((e) => !have.has(e.eventId))].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    home.value = fresh
    void session.countTasks(home.value)
  } catch (e) {
    problem.value = problemText(e)
  }
}
onMounted(load)

async function run(action: () => Promise<unknown>) {
  busy.value = true
  problem.value = ''
  try {
    await action()
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
const answer = (eventId: number, memberId: number, a: Answer) => run(async () => {
  await api.answer(eventId, memberId, { answer: a })
  given[key(eventId, memberId)] = a
  toast(`Saved: ${{ yes: 'Going', maybe: 'Maybe', no: 'Not going' }[a]}.`)
})
const guests = reactive<Record<string, number>>({})
const bring = (eventId: number, memberId: number, n: number) => run(async () => {
  await api.answer(eventId, memberId, { answer: 'yes', guests: n })
  guests[key(eventId, memberId)] = n
})
const answerAll = (e: Home['answers'][number], a: Answer) => run(async () => {
  for (const y of e.youth) {
    await api.answer(e.eventId, y.memberId, { answer: a })
    given[key(e.eventId, y.memberId)] = a
  }
})

// A scout's own badges: the stages closest to done.
const mine = ref<{ memberId: number; progress: MemberProgress } | null>(null)
onMounted(async () => {
  if (session.me?.role !== 'youth') return
  const me = (await api.members().catch(() => []))[0]
  if (!me) return
  const progress = await api.progress(me.id).catch(() => null)
  if (progress) mine.value = { memberId: me.id, progress }
})
const closest = computed(() => (mine.value?.progress.oas ?? [])
  .flatMap((s) => (s.next && s.next.done < s.next.total ? [{ skill: s.skill, ...s.next }] : []))
  .sort((a, b) => b.done / b.total - a.done / a.total).slice(0, 3))
// A scout sees the next event to answer, then their badges, then the other events.
const groups = computed(() => {
  const split = !!mine.value && closest.value.length > 0 && asked.value.length > 1
  return split
    ? [{ title: 'Are you coming?', label: 'Next event to answer', events: asked.value.slice(0, 1) },
       { title: 'More events to answer', label: 'More events to answer', events: asked.value.slice(1) }]
    : [{ title: 'Are you coming?', label: 'Events to answer', events: asked.value }]
})
const confirmWork = (c: Home['confirm'][number]) => run(() => api.mark(c.memberId, c.requirementId, { state: 'ready', on: today(), notes: '' }))
const notYet = (c: Home['confirm'][number]) => run(() => api.unmark(c.memberId, c.requirementId))

const family = computed(() => session.me?.role === 'parent' || session.me?.role === 'youth')
const team = computed(() => home.value?.team ?? null)
const toDo = computed(() => session.tasks)
const next = computed(() => home.value?.upcoming[0] ?? null)
const reviewCount = computed(() => team.value?.review?.reduce((n, r) => n + r.count, 0) ?? 0)
// What the youth still need of an event's badge work: "4 you still need", or "Sam needs 4, Alex needs 2".
function needLine(e: { youth: { firstName: string; need: number }[] }) {
  const need = e.youth.filter((y) => y.need > 0)
  if (session.me?.role === 'youth') return need.length ? `${need[0]!.need} you still need` : ''
  return need.map((y) => `${y.firstName} needs ${y.need}`).join(', ')
}
</script>

<template>
  <UiPageHeading :title="`Hello, ${session.me?.name.split(' ')[0] ?? ''}`"><UiButton v-if="session.sendsMessages" to="/messages/new">New message</UiButton></UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <RollNow v-if="session.me?.role === 'leader' || session.may('schedule')" />
  <template v-if="home">
    <UiEmpty v-if="!toDo" title="Nothing needs you right now." />
    <p v-else class="quiet">You have {{ toDo }} {{ toDo === 1 ? 'thing' : 'things' }} to do.</p>

    <div v-if="home.owing.length || home.replies.length || team?.owing?.people || family" class="notices" aria-label="Notifications">
      <div v-if="home.owing.length" class="notice owing">
        <div class="notice-label">Fees owing</div>
        <div v-for="o in home.owing" :key="o.memberId" class="notice-line"><strong class="amount">{{ dollars(o.cents) }}</strong> for {{ o.firstName }} <RouterLink :to="`/members/${o.memberId}`">See what for</RouterLink></div>
      </div>
      <div v-if="team?.owing?.people" class="notice owing">
        <div class="notice-label">Money owing</div>
        <div class="notice-line"><strong class="amount">{{ dollars(team.owing.cents) }}</strong> from {{ team.owing.people }} {{ team.owing.people === 1 ? 'person' : 'people' }} <RouterLink to="/fees">Fees</RouterLink></div>
      </div>
      <div v-if="family" class="notice">
        <div class="notice-label">Scouter team</div>
        <div v-for="r in home.replies" :key="r.id" class="notice-line">Answered: <RouterLink :to="`/inbox/${r.id}`">{{ r.subject }}</RouterLink></div>
        <UiButton variant="soft" to="/inbox?new=1">Message the Scouter team</UiButton>
      </div>
    </div>

    <template v-for="(g, i) in groups" :key="i">
      <section v-if="g.events.length" class="task" :aria-label="g.label">
        <h2>{{ g.title }} <span v-if="i === 0 && waiting" class="count">{{ waiting }}</span></h2>
        <article v-for="e in g.events" :key="e.eventId" class="task-card" :class="{ settled: answered(e) }">
          <RouterLink :to="`/events/${e.eventId}`" class="event-title">{{ e.title }}</RouterLink>
          <div class="quiet">{{ when(e.startsAt, e.endsAt, e.allDay) }}<template v-if="e.location"> · {{ e.location }}</template><template v-if="e.youth.some((y) => y.costCents !== e.youth[0]!.costCents)"> · {{ e.youth.map((y) => `${y.firstName} ${y.costCents ? dollars(y.costCents) : 'free'}`).join(', ') }}</template><template v-else-if="e.youth[0]?.costCents"> · {{ dollars(e.youth[0].costCents) }}</template></div>
          <div v-if="e.badges.length" class="counts-toward">Counts toward {{ e.badges.join(', ') }}<template v-if="needLine(e)"> · {{ needLine(e) }}</template></div>
          <div v-for="y in e.youth" :key="y.memberId" class="answer-row">
            <span v-if="asked.some((x) => x.youth.length > 1) || session.me?.role !== 'youth'">{{ y.firstName }}</span>
            <AnswerButtons :answer="given[key(e.eventId, y.memberId)] ?? null" :name="y.firstName" :disabled="busy" @pick="answer(e.eventId, y.memberId, $event)" />
            <label v-if="e.guestsAllowed && given[key(e.eventId, y.memberId)] === 'yes'" class="guests">Guests
              <select class="ui-input" :value="guests[key(e.eventId, y.memberId)] ?? 0" :disabled="busy" :aria-label="`Guests coming with ${y.firstName}`" @change="bring(e.eventId, y.memberId, Number(($event.target as HTMLSelectElement).value))"><option v-for="n in 11" :key="n" :value="n - 1">{{ n - 1 }}</option></select>
              <span v-if="e.costGuestCents" class="quiet small">{{ dollars(e.costGuestCents) }} each</span>
            </label>
          </div>
          <UiButton v-if="e.youth.length > 1 && !e.youth.some((y) => given[key(e.eventId, y.memberId)])" variant="link" :disabled="busy" @click="answerAll(e, 'yes')">Everyone is going</UiButton>
          <p v-if="answered(e)" class="saved" role="status">Saved. Tap another answer to change it.</p>
        </article>
      </section>

      <section v-if="i === 0 && mine && closest.length" class="task" aria-label="My badges">
        <h2>Badges you are close to</h2>
        <RouterLink v-for="b in closest" :key="b.badgeId" :to="`/members/${mine.memberId}/badges/${b.badgeId}`" class="task-card badge-next">
          <img :src="`/api/badges/${b.badgeId}/image`" alt="" width="48" height="48" loading="lazy" />
          <span class="grow">
            <strong>{{ b.skill }} {{ b.stage }}</strong>
            <UiMeter :done="b.done" :total="b.total" />
          </span>
        </RouterLink>
        <p><RouterLink :to="`/members/${mine.memberId}`">All my badges</RouterLink></p>
      </section>
    </template>

    <section v-if="home.adultEvents?.length" class="task" aria-label="For adults: are you coming?">
      <h2>For adults: are you coming?</h2>
      <RouterLink v-for="e in home.adultEvents" :key="e.eventId" :to="`/events/${e.eventId}`" class="task-card ask-card">
        <span><strong>{{ e.title }}</strong><span class="quiet"> · {{ when(e.startsAt, e.endsAt, e.allDay) }}</span></span>
        <span class="go">Answer</span>
      </RouterLink>
    </section>
    <section v-if="home.sheets?.length" class="task" aria-label="Help needed">
      <h2>Help needed</h2>
      <RouterLink v-for="s in home.sheets" :key="s.eventId" :to="`/events/${s.eventId}#sign-up-sheet`" class="task-card ask-card">
        <span>
          <strong>{{ s.title }}</strong><span class="quiet"> · {{ day(s.startsAt) }}</span>
          <span class="needs">{{ s.first.map((x) => `${x.title}: ${x.left} needed`).join(' · ') }}<template v-if="s.open > s.first.length"> · and {{ s.open - s.first.length }} more</template></span>
        </span>
        <span class="go">Sign up</span>
      </RouterLink>
    </section>

    <section v-if="home.proposals.length" class="task" :aria-label="home.proposals[0]!.toDecide ? `Events suggested by ${session.words.youth}s` : 'Events you suggested'">
      <h2>{{ home.proposals[0]!.toDecide ? `Events suggested by ${session.words.youth}s` : 'Events you suggested' }} <span v-if="home.proposals[0]!.toDecide" class="count">{{ home.proposals.length }}</span></h2>
      <article v-for="s in home.proposals" :key="s.id" class="task-card">
        <RouterLink :to="s.eventId && !s.toDecide ? `/events/${s.eventId}` : `/suggestions/${s.id}`" class="event-title">{{ s.title }}</RouterLink>
        <UiTag v-if="!s.toDecide" :tone="s.status === 'returned' ? 'problem' : 'neutral'">{{ PROPOSAL_STATUS[s.status as keyof typeof PROPOSAL_STATUS] }}</UiTag>
        <div class="quiet">{{ day(s.startsAt) }}<template v-if="s.toDecide"> · from {{ s.by }}</template></div>
        <div v-if="!s.toDecide && s.note" class="small">A Scouter wrote: {{ s.note }}</div>
      </article>
      <p class="small no-print"><RouterLink to="/suggestions">All suggestions, with the answered ones</RouterLink></p>
    </section>
    <p v-if="session.suggests" class="no-print"><UiButton variant="soft" to="/suggest">Have an idea? Suggest an event</UiButton></p>
    <section v-if="home.reviews.length" class="task" aria-label="How did it go?">
      <h2>How did it go? <span class="count">{{ home.reviews.length }}</span></h2>
      <article v-for="r in home.reviews" :key="`${r.eventId}-${r.memberId}`" class="task-card row tight">
        <div class="grow"><strong>{{ r.title }}</strong><div class="quiet">{{ day(r.startsAt) }}<template v-if="session.me?.role !== 'youth'"> · {{ r.firstName }}</template></div></div>
        <UiButton variant="soft" :to="`/events/${r.eventId}#review`">Tell us</UiButton>
      </article>
    </section>

    <section v-if="home.consents.length" class="task" aria-label="Consent forms to sign">
      <h2>Consent forms to sign <span class="count">{{ home.consents.length }}</span></h2>
      <article v-for="c in home.consents" :key="`${c.eventId}-${c.memberId}`" class="task-card row tight">
        <div class="grow"><strong>{{ c.title }}</strong><div class="quiet">{{ day(c.startsAt) }} · for {{ c.firstName }}</div></div>
        <UiButton variant="soft" :to="`/events/${c.eventId}/consent/${c.memberId}`">Sign</UiButton>
      </article>
    </section>

    <section v-if="home.confirm.length" class="task" aria-label="Badge work to confirm">
      <h2>Badge work to confirm <span class="count">{{ home.confirm.length }}</span></h2>
      <article v-for="c in home.confirm" :key="`${c.memberId}-${c.requirementId}`" class="task-card">
        <div><strong>{{ c.firstName }}</strong> says this is done: <RouterLink :to="`/members/${c.memberId}/badges/${c.badgeId}`">{{ c.badgeName }} {{ c.code }}</RouterLink></div>
        <div class="quiet">{{ c.text }}</div>
        <div v-if="c.notes" class="small">“{{ c.notes }}”</div>
        <div class="answer-row">
          <UiButton :disabled="busy" @click="confirmWork(c)">Yes, it's done</UiButton>
          <UiButton variant="soft" :disabled="busy" @click="notYet(c)">Not yet</UiButton>
        </div>
      </article>
    </section>

    <FamilyProgress v-if="home.children.length" :children="home.children" />

    <template v-if="team">
      <section v-if="team.group?.invited.length" class="task" aria-label="Are you coming?">
        <h2>Are you coming? <span class="count">{{ team.group.invited.length }}</span></h2>
        <article v-for="e in team.group.invited" :key="e.eventId" class="task-card">
          <RouterLink :to="`/events/${e.eventId}`" class="event-title">{{ e.title }}</RouterLink>
          <div class="quiet">{{ when(e.startsAt, e.endsAt, e.allDay) }}<template v-if="e.location"> · {{ e.location }}</template></div>
          <div class="row">
            <button type="button" class="choice yes" :disabled="busy" @click="answer(e.eventId, e.memberId, 'yes')">Going</button>
            <button type="button" class="choice maybe" :disabled="busy" @click="answer(e.eventId, e.memberId, 'maybe')">Maybe</button>
            <button type="button" class="choice no" :disabled="busy" @click="answer(e.eventId, e.memberId, 'no')">Not going</button>
          </div>
        </article>
      </section>
      <section v-if="team.group && (team.group.incidents || team.group.lapsing)" class="task" aria-label="For the group">
        <h2>For the group</h2>
        <UiCard v-if="team.group.incidents" to="/incidents" :title="`${team.group.incidents} ${team.group.incidents === 1 ? 'incident' : 'incidents'} to review`" />
        <UiCard v-if="team.group.lapsing" to="/group" :title="`${team.group.lapsing} Scouter ${team.group.lapsing === 1 ? 'qualification' : 'qualifications'} missing, expired or expiring`" />
      </section>
      <section v-if="team.approve?.length" class="task" aria-label="Forms to approve">
        <h2>Forms waiting for your approval <span class="count">{{ team.approve.length }}</span></h2>
        <UiCard v-for="f in team.approve" :key="f.eventId" :to="`/events/${f.eventId}/form`" :title="f.title" :meta="day(f.startsAt)"><UiTag v-if="new Date(f.startsAt).getTime() < Date.now()" tone="problem">Past due</UiTag></UiCard>
      </section>
      <section v-if="team.inbox?.length" class="task" aria-label="Messages from families">
        <h2>Messages from families <span class="count">{{ team.inbox.length }}</span></h2>
        <UiCard v-for="m in team.inbox" :key="m.id" :to="`/inbox/${m.id}`" :title="m.subject" :meta="m.from" />
      </section>
      <section v-if="team.events?.length" class="task" aria-label="Events needing attention">
        <h2>Events needing attention <span class="count">{{ team.events.length }}</span></h2>
        <UiCard v-for="e in team.events" :key="`${e.eventId}-${e.needs[0]}`" :to="e.to" :title="e.title" :meta="`${day(e.startsAt)} · ${e.needs.join(' · ')}`" />
      </section>
      <section v-if="team.review?.length" class="task" aria-label="Badge work to review">
        <h2>Badge work to review <span class="count">{{ reviewCount }}</span></h2>
        <article class="task-card review-list">
          <RouterLink v-for="r in team.review" :key="r.memberId" :to="`/members/${r.memberId}/badges/${r.badgeId}`"><span class="grow">{{ r.name }}</span><span class="quiet">{{ r.count }} to review</span><span aria-hidden="true">›</span></RouterLink>
        </article>
      </section>
    </template>

    <section v-if="home.elsewhere.length" class="task" aria-label="In your other sections">
      <h2>In your other sections</h2>
      <article v-for="s in home.elsewhere" :key="s.sectionId" class="task-card other-section" :data-section="s.key">
        <strong class="section-name">{{ s.name }}</strong>
        <a v-for="e in s.events" :key="`${e.eventId}-${e.needs[0]}`" :href="e.to" @click.prevent="session.switchSection(s.sectionId, e.to)"><span class="grow">{{ e.title }}<span class="quiet"> · {{ day(e.startsAt) }} · {{ e.needs.join(' · ') }}</span></span><span aria-hidden="true">›</span></a>
        <a v-if="s.review" href="/" @click.prevent="session.switchSection(s.sectionId, '/')"><span class="grow">{{ s.review }} {{ s.review === 1 ? 'piece' : 'pieces' }} of badge work to review</span><span aria-hidden="true">›</span></a>
        <a v-if="s.proposals" href="/suggestions" @click.prevent="session.switchSection(s.sectionId, '/suggestions')"><span class="grow">{{ s.proposals }} {{ s.proposals === 1 ? 'event' : 'events' }} suggested by {{ s.youth.toLowerCase() }}s to answer</span><span aria-hidden="true">›</span></a>
        <a v-if="s.owing" href="/fees" @click.prevent="session.switchSection(s.sectionId, '/fees')"><span class="grow">{{ dollars(s.owing.cents) }} owing from {{ s.owing.people }} {{ s.owing.people === 1 ? 'person' : 'people' }}</span><span aria-hidden="true">›</span></a>
      </article>
    </section>

    <p class="next-up">
      <template v-if="next">Next on the calendar: <RouterLink :to="`/events/${next.eventId}`">{{ next.title }}</RouterLink>, {{ when(next.startsAt, next.endsAt, next.allDay).replace(/\.$/, '') }}. </template>
      <RouterLink to="/calendar">Calendar</RouterLink>
    </p>

  </template>
</template>
