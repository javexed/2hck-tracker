<script setup lang="ts">
// An event a scout suggests, with its plan. The scout fills it in and can
// change it until it is answered; a leader who runs the calendar approves it,
// sends it back with a note, or declines it.
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { EVENT_KINDS, PROGRAM_AREAS, PROPOSAL_STATUS, type Proposal, type ProposalInput } from 'shared'
import { api, problemText } from '../api'
import { dollars, toCents, toLocalInput, when } from '../lib/dates'
import { toast } from '../lib/toast'
import BadgePicker from '../components/BadgePicker.vue'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiField, UiInput, UiNotice, UiPageHeading, UiTag, UiTextarea, ask } from '../ui'

const session = useSession()

const props = defineProps<{ id?: number }>()
const router = useRouter()
const p = ref<Proposal | null>(null)
const problem = ref('')
const busy = ref(false)
const editing = ref(!props.id)
const KINDS = EVENT_KINDS.filter((k) => !['Deadline', 'Important Date', 'Training', 'Planning', 'Parent Participation', 'Linking Event', 'Virtual Event'].includes(k))

const f = ref({ title: '', kind: 'Other Activity', date: '', start: '10:00', end: '15:00', many: false, lastDate: '', location: '', why: '', cost: '', bring: '', leads: '', timetable: [] as { day: number; starts: string; title: string }[], areas: [] as string[], requirementIds: [] as string[] })
function fill(x: Proposal) {
  const s = toLocalInput(x.startsAt), e = x.endsAt ? toLocalInput(x.endsAt) : ''
  const many = !!e && e.slice(0, 10) !== s.slice(0, 10)
  f.value = { title: x.title, kind: x.kind, date: s.slice(0, 10), start: s.slice(11), end: e ? e.slice(11) : '', many, lastDate: many ? e.slice(0, 10) : '', location: x.location, why: x.why, cost: x.costYouthCents ? String(x.costYouthCents / 100) : '', bring: x.bring, leads: x.leads, timetable: x.timetable.map((t) => ({ ...t })), areas: [...x.areas], requirementIds: x.requirements.map((r) => r.id) }
}
onMounted(async () => {
  if (!props.id) return
  try {
    p.value = await api.proposal(props.id)
    fill(p.value)
  } catch (e) {
    problem.value = problemText(e)
  }
})

// The days it covers, for the timetable.
const dayNames = computed(() => {
  const v = f.value
  if (!v.date) return ['The day']
  const first = new Date(`${v.date}T12:00:00`), last = v.many && v.lastDate ? new Date(`${v.lastDate}T12:00:00`) : first
  const n = Math.min(31, Math.max(1, Math.round((last.getTime() - first.getTime()) / 86400_000) + 1))
  return Array.from({ length: n }, (_, i) => new Date(first.getTime() + i * 86400_000).toLocaleDateString('en-CA', { weekday: 'long', day: 'numeric', month: 'short' }))
})
const shownDay = (i: number) => {
  const d = new Date(p.value!.startsAt)
  d.setDate(d.getDate() + i)
  return d.toLocaleDateString('en-CA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Toronto' })
}
const clock = (t: string) => {
  const [h, m] = t.split(':').map(Number) as [number, number]
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'a.m.' : 'p.m.'}`
}
const areaName = (id: string) => PROGRAM_AREAS.find((a) => a.id === id)?.name ?? id

function input(): ProposalInput | string {
  const v = f.value
  if (!v.title.trim()) return 'Give it a name.'
  if (!v.date || !v.start) return 'Say when it starts.'
  if (v.many && !v.lastDate) return 'Say which day it ends.'
  if (!v.why.trim()) return `Say why the ${session.words.unit} should do it.`
  const cents = v.cost.trim() ? toCents(v.cost) : 0
  if (Number.isNaN(cents) || cents < 0) return 'The cost is not a number.'
  const starts = new Date(`${v.date}T${v.start}`)
  const ends = v.end ? new Date(`${v.many ? v.lastDate : v.date}T${v.end}`) : null
  if (ends && ends <= starts) return 'It ends before it starts.'
  const rows = v.timetable.filter((t) => t.title.trim())
  if (rows.some((t) => !t.starts)) return 'Every line of the timetable needs a time.'
  return {
    title: v.title.trim(), kind: v.kind, startsAt: starts.toISOString(), endsAt: ends ? ends.toISOString() : null, location: v.location.trim(), why: v.why.trim(), costYouthCents: cents, bring: v.bring, leads: v.leads,
    timetable: rows.map((t) => ({ day: Math.min(t.day, dayNames.value.length - 1), starts: t.starts, title: t.title.trim() })), areas: v.areas as ProposalInput['areas'], requirementIds: v.requirementIds,
  }
}
async function run(what: () => Promise<void>) {
  busy.value = true
  problem.value = ''
  try {
    await what()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
const send = () => run(async () => {
  const body = input()
  if (typeof body === 'string') { problem.value = body; return }
  if (p.value) await api.saveProposal(p.value.id, body); else await api.addProposal(body)
  toast('Sent to the Scouters. You will see their answer on your home page.')
  await router.replace('/')
})
const withdraw = async () => (await ask({ title: 'Withdraw this suggestion?', body: 'It is removed for good.', yes: 'Withdraw', danger: true })) && run(async () => {
  await api.dropProposal(p.value!.id)
  toast('Suggestion withdrawn')
  await router.replace('/')
})

/** Whether a suggestion being changed already says more than the idea: then all of it shows. */
const planned = !!props.id

// The leader's answer.
const note = ref('')
const decide = (decision: 'approve' | 'return' | 'decline') => run(async () => {
  if (decision !== 'approve' && !note.value.trim()) { problem.value = `Write a note first, so the ${session.words.youth} knows what to do next.`; return }
  if (decision === 'approve' && !(await ask({ title: `Approve "${p.value!.title}"?`, body: 'It goes on the calendar as an event. Sign-up stays closed until you open it.', yes: 'Approve' }))) return
  const done = await api.decideProposal(p.value!.id, { decision, note: note.value })
  if (done.eventId) {
    toast('Approved. It is on the calendar: check it over, then open sign-up.')
    await router.replace(`/events/${done.eventId}/edit`)
  } else {
    toast(decision === 'return' ? `Sent back to the ${session.words.youth}` : 'Declined')
    await router.replace('/')
  }
})
</script>

<template>
  <RouterLink to="/" class="ui-back">← Home</RouterLink>
  <!-- Reading it: the scout after sending, and leaders. -->
  <template v-if="p && !editing">
    <UiPageHeading :title="p.title"><template #tags><UiTag :tone="p.status === 'declined' ? 'problem' : 'neutral'">{{ PROPOSAL_STATUS[p.status] }}</UiTag></template></UiPageHeading>
    <p class="quiet">Suggested by {{ p.mine ? 'you' : p.by }}</p>
    <UiNotice v-if="p.note" tone="info"><strong>{{ p.decidedBy || 'A Scouter' }} wrote:</strong> {{ p.note }}</UiNotice>
    <p v-if="p.eventId"><UiButton :to="`/events/${p.eventId}`">See it on the calendar</UiButton></p>
    <dl class="facts">
      <dt>What</dt><dd>{{ p.kind || 'Event' }}</dd>
      <dt>When</dt><dd>{{ when(p.startsAt, p.endsAt, false) }}</dd>
      <dt>Where</dt><dd>{{ p.location || 'Not said' }}</dd>
      <dt>Why</dt><dd class="multiline">{{ p.why }}</dd>
      <dt>Cost for each {{ session.words.youth }}</dt><dd>{{ p.costYouthCents ? dollars(p.costYouthCents) : 'Nothing' }}</dd>
      <template v-if="p.leads"><dt>Who leads what</dt><dd class="multiline">{{ p.leads }}</dd></template>
      <template v-if="p.bring"><dt>What to bring</dt><dd class="multiline">{{ p.bring }}</dd></template>
      <template v-if="p.areas.length"><dt>Program Areas</dt><dd>{{ p.areas.map(areaName).join(', ') }}</dd></template>
      <template v-if="p.requirements.length"><dt>Badge work</dt><dd>{{ p.requirements.map((r) => `${r.badgeName}: ${r.code}`).join(' · ') }}</dd></template>
    </dl>
    <template v-if="p.timetable.length">
      <h2>Timetable</h2>
      <ul class="plain-list"><li v-for="(t, i) in p.timetable" :key="i">{{ shownDay(t.day) }}, {{ clock(t.starts) }}: {{ t.title }}</li></ul>
    </template>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div v-if="p.may.change" class="row tight">
      <UiButton @click="editing = true">{{ p.status === 'returned' ? 'Change it and send again' : 'Change it' }}</UiButton>
      <UiButton variant="link" :disabled="busy" @click="withdraw">Withdraw</UiButton>
    </div>
    <form v-if="p.may.decide" class="form panel" @submit.prevent>
      <h2>Your answer</h2>
      <UiTextarea v-model="note" :rows="3" maxlength="1000" placeholder="Needed to send it back or decline. Optional when approving." :label="`Note to the ${session.words.youth}`" :required="false" />
      <div class="row tight">
        <UiButton :disabled="busy" @click="decide('approve')">Approve: put it on the calendar</UiButton>
        <UiButton variant="soft" :disabled="busy" @click="decide('return')">Send back to change</UiButton>
        <UiButton variant="soft" :disabled="busy" @click="decide('decline')">Decline</UiButton>
      </div>
      <p class="quiet small">Approved, it becomes an event marked youth-led, with this timetable and kit list in its camp plan. You can change anything afterwards; sign-up stays closed until you open it.</p>
    </form>
  </template>

  <!-- Filling it in: a scout. -->
  <form v-else-if="editing" class="form" @submit.prevent="send">
    <UiPageHeading :title="p ? 'Change your suggestion' : 'Suggest an event'" />
    <p class="quiet">Tell us your idea. A Scouter says yes, or writes back with what to change.</p>
    <UiNotice v-if="p?.note" tone="info"><strong>{{ p.decidedBy || 'A Scouter' }} wrote:</strong> {{ p.note }}</UiNotice>
    <UiInput v-model="f.title" maxlength="120" placeholder="Canoe day on the river" label="What is it called?" required />
    <UiField v-slot="fl" label="What kind of thing?"><select :id="fl.id" class="ui-input" v-model="f.kind"><option v-for="k in KINDS" :key="k" :value="k">{{ k }}</option></select></UiField>
    <div class="row">
      <UiInput v-model="f.date" type="date" required label="Day" />
      <UiInput v-model="f.start" type="time" required label="Starts" />
      <UiInput v-if="f.many" v-model="f.lastDate" type="date" :min="f.date" label="Last day" :required="false" />
      <UiInput v-model="f.end" type="time" label="Ends" :required="false" />
    </div>
    <UiCheck v-model="f.many">More than one day</UiCheck>
    <UiInput v-model="f.location" maxlength="200" label="Where?" :required="false" />
    <UiTextarea v-model="f.why" :rows="3" maxlength="1000" placeholder="What we will learn or get out of it" label="Why should we do it?" required />
    <details class="more-plan" :open="planned">
      <summary>Add more of the plan, if you have it</summary>
      <UiInput v-model="f.cost" inputmode="decimal" placeholder="0" :label="`Cost for each ${session.words.youth}, in dollars`" :required="false" />
      <UiTextarea v-model="f.leads" :rows="3" maxlength="1000" placeholder="One line each: who, and what they look after" label="Who leads which part?" :required="false" />
      <UiTextarea v-model="f.bring" :rows="4" maxlength="2000" label="What to bring, one thing a line" :required="false" />
      <fieldset>
        <legend>Timetable</legend>
        <div v-for="(t, i) in f.timetable" :key="i" class="row tight">
          <select class="ui-input" v-if="dayNames.length > 1" v-model.number="t.day" aria-label="Day"><option v-for="(d, n) in dayNames" :key="n" :value="n">{{ d }}</option></select>
          <input class="ui-input" v-model="t.starts" type="time" aria-label="Time" />
          <span class="grow"><input class="ui-input" v-model="t.title" maxlength="120" aria-label="What happens" placeholder="What happens" /></span>
          <UiButton variant="link" class="small" @click="f.timetable.splice(i, 1)">Remove</UiButton>
        </div>
        <UiButton variant="soft" class="small" @click="f.timetable.push({ day: 0, starts: f.timetable.at(-1)?.starts ?? f.start, title: '' })">Add a line</UiButton>
      </fieldset>
      <fieldset>
        <legend>What it helps with</legend>
        <div class="areas" role="group" aria-label="Program Areas">
          <label v-for="a in PROGRAM_AREAS" :key="a.id" class="ui-check"><input v-model="f.areas" type="checkbox" :value="a.id" /><span>{{ a.name }}</span></label>
        </div>
        <BadgePicker v-model="f.requirementIds" :badge-ids="[...new Set(p?.requirements.map((r) => r.badgeId) ?? [])]" />
      </fieldset>
    </details>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div class="row tight">
      <UiButton type="submit" :disabled="busy">Send to the Scouters</UiButton>
      <UiButton variant="soft" to="/">Cancel</UiButton>
    </div>
  </form>
  <UiNotice v-else-if="problem" tone="problem">{{ problem }}</UiNotice>
</template>
