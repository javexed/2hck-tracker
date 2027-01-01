<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { AUDIENCE_LABELS, SMS_MAX, type Audience, type AudienceKind, type EventSummary, type MemberList, type MemberSummary, type MessagePreview, type MessageTemplate, type Patrol } from 'shared'
import { api, problemText } from '../api'
import { day, when } from '../lib/dates'
import { useSession } from '../stores/session'
import { toast } from '../lib/toast'
import { UiButton, UiField, UiInput, UiNotice, UiPageHeading, UiTextarea, ask } from '../ui'

const session = useSession()
// The commissioner and the committee write to Scouters only.
const scoutersOnly = computed(() => !session.sendsMessages)

const router = useRouter()
const route = useRoute()
const ALL_KINDS = Object.keys(AUDIENCE_LABELS) as AudienceKind[]
// "A saved list" only once there is one.
const KINDS = computed(() => (scoutersOnly.value ? (['scouters', 'leaders', 'group'] as AudienceKind[]) : ALL_KINDS.filter((k) => k !== 'list' || lists.value.length > 0)))
const f = reactive({
  kind: 'everyone' as AudienceKind, patrolId: 0, eventId: 0, listId: 0, memberIds: [] as number[], exceptIds: [] as number[],
  subject: '', body: '', smsText: '', urgent: false, inviteId: 0, channels: 'both' as 'both' | 'email' | 'sms',
})
const patrols = ref<Patrol[]>([])
const lists = ref<MemberList[]>([])
const templates = ref<MessageTemplate[]>([])
const template = ref(0)
async function useTemplate() {
  const t = templates.value.find((x) => x.id === template.value)
  if (t && (!(f.subject || f.body) || (await ask({ title: 'Replace what is written with the template?', yes: 'Replace' })))) Object.assign(f, { subject: t.subject, body: t.body, smsText: t.smsText })
}
async function keepTemplate() {
  const name = prompt('Name for this template', templates.value.find((x) => x.id === template.value)?.name ?? f.subject)?.trim()
  if (!name) return
  try {
    templates.value = await api.saveTemplate({ name, subject: f.subject, body: f.body, smsText: f.smsText })
    template.value = templates.value.find((x) => x.name === name)?.id ?? 0
  } catch (e) {
    problem.value = problemText(e)
  }
}
async function dropTemplate() {
  const t = templates.value.find((x) => x.id === template.value)
  if (!t || !(await ask({ title: `Remove the template ${t.name}?`, yes: 'Remove', danger: true }))) return
  templates.value = await api.removeTemplate(t.id)
  template.value = 0
}
async function keepList() {
  const name = prompt('Name for this list')?.trim()
  if (!name) return
  try {
    lists.value = await api.saveList({ name, memberIds: f.memberIds })
    Object.assign(f, { kind: 'list', listId: lists.value.find((l) => l.name === name)?.id ?? 0 })
  } catch (e) {
    problem.value = problemText(e)
  }
}
/** Opens a saved list as chosen people, to change who is on it and save it again. */
function editList() {
  const l = lists.value.find((x) => x.id === f.listId)
  if (l) Object.assign(f, { kind: 'members', memberIds: [...l.memberIds] })
}
async function dropList() {
  const l = lists.value.find((x) => x.id === f.listId)
  if (!l || !(await ask({ title: `Remove the list ${l.name}?`, yes: 'Remove', danger: true }))) return
  lists.value = await api.removeList(l.id)
  f.listId = 0
}
const events = ref<EventSummary[]>([])
const members = ref<MemberSummary[]>([])
const sending = ref(true)
const test = ref(false)
const pilot = ref(false)
const off = ref<{ email: boolean; sms: boolean }>({ email: false, sms: false })
const preview = ref<MessagePreview | null>(null)
const previewProblem = ref('')
const problem = ref('')
const busy = ref(false)

onMounted(async () => {
  try {
    if (scoutersOnly.value) f.kind = 'scouters'
    const [p, e, m, s] = await Promise.all([scoutersOnly.value ? [] : api.patrols(), api.events(), scoutersOnly.value ? [] : api.members(), api.messaging()])
    patrols.value = p
    if (!scoutersOnly.value) [lists.value, templates.value] = await Promise.all([api.lists().catch(() => []), api.templates().catch(() => [])])
    const now = Date.now()
    events.value = e.filter((x) => new Date(x.endsAt ?? x.startsAt).getTime() > now && x.status !== 'cancelled')
    members.value = m.filter((x) => x.status === 'active' && (x.kind === 'youth' || x.kind === 'leader' || x.kind === 'other'))
    sending.value = s.sending
    pilot.value = s.pilot
    test.value = s.test
    off.value = { email: s.sending && !s.email, sms: s.sending && !s.sms }
    // From an event page: /messages/new?event=12
    const eventId = Number(route.query.event)
    if (eventId) Object.assign(f, { kind: 'event_going', eventId })
    // An invitation from an event page: /messages/new?event=12&invite=1
    const invited = route.query.invite ? e.find((x) => x.id === eventId) : undefined
    if (invited) Object.assign(f, { kind: 'event_unanswered', inviteId: invited.id })
  } catch (err) {
    problem.value = problemText(err)
  }
})

const audience = computed<Audience>(() => ({
  kind: f.kind,
  ...(f.kind === 'patrol' && f.patrolId ? { patrolId: f.patrolId } : {}),
  ...((f.kind === 'event_going' || f.kind === 'event_unanswered') && f.eventId ? { eventId: f.eventId } : {}),
  ...(f.kind === 'list' && f.listId ? { listId: f.listId } : {}),
  ...(f.kind === 'members' ? { memberIds: f.memberIds } : {}),
  ...(f.kind !== 'members' && f.exceptIds.length ? { exceptIds: f.exceptIds } : {}),
}))
// Another audience starts with nobody left out.
watch(() => [f.kind, f.patrolId, f.eventId, f.listId], () => { f.exceptIds = [] })
// An invitation to a leaders-only event is not for youth: they are not offered, and any already ticked are dropped.
const adultsOnly = computed(() => !!events.value.find((e) => e.id === f.inviteId)?.leadersOnly)
// An event for adults asks each adult for themself, so an invitation that asks about youth does not fit it.
const pickable = computed(() => (adultsOnly.value ? members.value.filter((m) => m.kind !== 'youth') : members.value))
watch(adultsOnly, (on) => { if (on) f.memberIds = f.memberIds.filter((id) => pickable.value.some((m) => m.id === id)) })
// An invitation starts with words already written, for the email and for the text: whatever is still empty is filled in.
watch(() => [f.inviteId, events.value.length], () => {
  const e = events.value.find((x) => x.id === f.inviteId)
  if (!e) return
  const at = when(e.startsAt, e.endsAt, e.allDay)
  if (!f.subject) f.subject = `Are you coming? ${e.title}`
  if (!f.body) f.body = `${e.title}\n${at}${e.location ? `\n${e.location}` : ''}\n\nPlease let us know if you are coming.`
  if (!f.smsText) f.smsText = `${e.title}, ${at}${e.location ? `, ${e.location}` : ''}.`.slice(0, 180)
})
const BY: ['both' | 'email' | 'sms', string][] = [['both', 'Email and text'], ['email', 'Email only'], ['sms', 'Text only']]
const leaveOut = (id: number, out: boolean) => { f.exceptIds = out ? [...f.exceptIds, id] : f.exceptIds.filter((x) => x !== id) }
watch(audience, async (a) => {
  preview.value = null
  previewProblem.value = ''
  try {
    preview.value = await api.previewMessage(a)
  } catch (e) {
    previewProblem.value = problemText(e)
  }
}, { immediate: true, deep: true })

const texts = computed(() => (preview.value ? (f.urgent ? preview.value.textsIfUrgent : preview.value.texts) : 0))

async function send() {
  if (!preview.value) return
  const mails = f.channels === 'sms' ? '' : `${preview.value.emails} ${preview.value.emails === 1 ? 'email' : 'emails'}`
  const txts = f.channels !== 'email' && (f.smsText.trim() || f.inviteId) && texts.value ? `${texts.value} ${texts.value === 1 ? 'text' : 'texts'}` : ''
  const what = [mails, txts].filter(Boolean).join(' and ')
  if (!(await ask(test.value ? { title: `Send ${what} to ${preview.value.label}?`, body: 'Test mode: they go to the Test centre, not to anyone.', yes: 'Send' } : sending.value ? { title: `Send ${what} to ${preview.value.label}?`, yes: 'Send' } : { title: 'Save this message?', body: `Sending is off, so nothing goes out (${what} would).`, yes: 'Save' }))) return
  busy.value = true
  problem.value = ''
  try {
    const { id } = await api.sendMessage({ audience: audience.value, subject: f.subject, body: f.body, smsText: f.channels === 'email' ? '' : f.smsText, urgent: f.urgent, channels: f.channels, ...(f.inviteId ? { inviteEventId: f.inviteId } : {}) })
    toast(test.value ? `In the Test centre: ${what}.` : sending.value ? `Sent: ${what}.` : 'Saved. Sending is off, so nothing went out.')
    await router.push(`/messages/${id}`)
  } catch (e) {
    problem.value = problemText(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <RouterLink to="/messages" class="ui-back">← Messages</RouterLink>
  <form class="form" @submit.prevent="send">
    <UiPageHeading :title="`New message${session.inSection}`" />
    <UiNotice v-if="test" tone="info">Test mode: the emails and texts go to the <RouterLink to="/test-centre">Test centre</RouterLink>, not to anyone.</UiNotice>
    <UiNotice v-else-if="!sending" tone="info">Sending is not switched on yet. The message is saved so you can see what would go out.</UiNotice>
    <UiNotice v-else-if="off.sms" tone="info">Texts are not switched on yet: only the email goes out.</UiNotice>
    <UiNotice v-else-if="off.email" tone="info">Email is not switched on yet: only the texts go out.</UiNotice>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div class="row">
      <UiField v-slot="fl" label="To"><select :id="fl.id" class="ui-input" v-model="f.kind">
          <option v-for="k in KINDS" :key="k" :value="k">{{ k === 'patrol' ? `A ${session.words.group}` : k === 'families' ? `${session.names.youth}s and their parents` : AUDIENCE_LABELS[k] }}</option>
        </select></UiField>
      <UiField v-if="f.kind === 'patrol'" v-slot="fl" :label="`${session.names.group}`"><select :id="fl.id" class="ui-input" v-model.number="f.patrolId">
          <option :value="0" disabled>Choose…</option>
          <option v-for="p in patrols" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select></UiField>
      <UiField v-if="f.kind === 'event_going' || f.kind === 'event_unanswered'" v-slot="fl" label="Event"><select :id="fl.id" class="ui-input" v-model.number="f.eventId">
          <option :value="0" disabled>Choose…</option>
          <option v-for="e in events" :key="e.id" :value="e.id">{{ day(e.startsAt) }} · {{ e.title }}</option>
        </select></UiField>
    </div>
    <div v-if="f.kind === 'list'" class="row">
      <UiField v-slot="fl" label="List"><select :id="fl.id" class="ui-input" v-model.number="f.listId">
          <option :value="0" disabled>Choose…</option>
          <option v-for="l in lists" :key="l.id" :value="l.id">{{ l.name }} ({{ l.memberIds.length }})</option>
        </select></UiField>
      <UiButton v-if="f.listId" variant="link" @click="editList">Change who is on it</UiButton>
      <UiButton v-if="f.listId" variant="link" @click="dropList">Remove list</UiButton>
    </div>
    <UiField v-slot="fl" label="Ask if they are coming to"><select :id="fl.id" class="ui-input" v-model.number="f.inviteId">
        <option :value="0">Nothing: just a message</option>
        <option v-for="e in events" :key="e.id" :value="e.id">{{ day(e.startsAt) }} · {{ e.title }}</option>
      </select></UiField>
    <p v-if="f.inviteId" class="quiet small">The email gets Yes / Maybe / No links and the calendar file. The text ends with “Is … coming? Reply YES, NO or MAYBE.”, one person at a time.</p>
    <fieldset v-if="f.kind === 'members'" class="pick-people">
      <legend>People <span class="count">{{ f.memberIds.length }}</span></legend>
      <label v-for="m in pickable" :key="m.id" class="check"><input v-model="f.memberIds" type="checkbox" :value="m.id" />{{ m.firstName }} {{ m.lastName }}<span v-if="m.kind !== 'youth'" class="quiet small">{{ m.kind === 'leader' ? 'leader' : 'group' }}</span></label>
    </fieldset>
    <UiButton v-if="f.kind === 'members' && f.memberIds.length" variant="link" @click="keepList">Save these people as a list</UiButton>
    <UiNotice v-if="pilot" tone="info">Pilot: only people on the pilot list really receive this. Everyone else's copy is held.</UiNotice>
    <p v-if="previewProblem" class="quiet">{{ previewProblem }}</p>
    <p v-else-if="preview" class="reach">
      <strong>{{ preview.people }}</strong> {{ preview.people === 1 ? 'person' : 'people' }} · <strong>{{ preview.emails }}</strong> email {{ preview.emails === 1 ? 'address' : 'addresses' }}<template v-if="preview.people"> (a youth's parents are always included)</template>
    </p>
    <details v-if="!previewProblem && preview && f.kind !== 'members' && preview.everyone.length" class="pick-people">
      <summary>Who gets it <span class="count">{{ preview.people }} of {{ preview.everyone.length }}</span></summary>
      <label v-for="m in preview.everyone" :key="m.id" class="ui-check"><input type="checkbox" :checked="!f.exceptIds.includes(m.id)" @change="leaveOut(m.id, !($event.target as HTMLInputElement).checked)" /><span>{{ m.name }}</span></label>
    </details>
    <UiNotice v-if="!previewProblem && preview?.alone.length" tone="warn">{{ preview.alone.join(', ') }} {{ preview.alone.length === 1 ? 'has' : 'have' }} no parent or guardian address on file. The section’s other Scouters get a copy, so that no Scouter writes to a youth alone.</UiNotice>
    <details v-if="!previewProblem && preview?.unreachable.length" class="unreachable">
      <summary>{{ preview.unreachable.length }} {{ preview.unreachable.length === 1 ? 'person has' : 'people have' }} no address on file and will not get this</summary>
      <ul><li v-for="n in preview.unreachable" :key="n">{{ n }}</li></ul>
    </details>
    <div class="row">
      <UiField v-if="templates.length" v-slot="fl" label="Start from"><select :id="fl.id" class="ui-input" v-model.number="template" @change="useTemplate">
          <option :value="0">A blank message</option>
          <option v-for="t in templates" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select></UiField>
      <UiButton v-if="template" variant="link" @click="dropTemplate">Remove template</UiButton>
      <UiButton v-if="f.subject && f.body" variant="link" @click="keepTemplate">Save as a template</UiButton>
    </div>
    <div class="ui-segmented" role="radiogroup" aria-label="Send by">
      <label v-for="[v, label] in BY" :key="v" :class="{ on: f.channels === v }"><input v-model="f.channels" type="radio" :value="v" />{{ label }}</label>
    </div>
    <p v-if="f.channels === 'sms' && preview" class="quiet small">{{ texts }} of {{ preview.emails }} {{ preview.emails === 1 ? 'address takes' : 'addresses take' }} texts. The others get nothing.</p>
    <UiInput v-model="f.subject" required maxlength="150" label="Subject" />
    <UiTextarea v-model="f.body" :rows="f.channels === 'sms' ? 3 : 10" required maxlength="20000" :label="`${f.channels === 'sms' ? 'For the record (not sent)' : 'Email'}`" />
    <label v-if="f.channels !== 'email'">Text <span class="quiet small">{{ f.smsText.length }} / {{ SMS_MAX }} · optional · goes to {{ texts }} {{ texts === 1 ? 'person' : 'people' }} who chose texts</span>
      <textarea class="ui-input" v-model="f.smsText" rows="2" :maxlength="SMS_MAX" />
    </label>
    <label class="check"><input v-model="f.urgent" type="checkbox" /> Urgent <span class="quiet small">also texts those who chose texts only when urgent</span></label>
    <div class="row">
      <UiButton type="submit" :disabled="busy || !preview || (f.channels === 'sms' ? !texts : !preview.emails)">{{ busy ? 'Sending…' : test ? 'Send to the Test centre' : sending ? (session.many ? `Send to ${session.section?.name}` : 'Send') : 'Save (not sent)' }}</UiButton>
    </div>
  </form>
</template>
