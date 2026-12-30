<script setup lang="ts">
import { computed, onMounted, ref, watch, nextTick, onBeforeUnmount } from 'vue'
import { ACTIVITY_CHECKLIST, ACTIVITY_CHECKLIST_GROUPS, CHECKLIST_BY_TRACKER, CHECKLIST_MAY_NOT_APPLY, FORM_STATUS_LABELS, RISK_LABELS, type ActivityFormView, type EventDetail, type MemberSummary } from 'shared'
import { api, problemText } from '../api'
import { forgetFile, lastFile, saveFile } from '../lib/download'
import { markup } from '../lib/markup'
import { day, when } from '../lib/dates'
import { useSession } from '../stores/session'

const props = defineProps<{ id: number }>()
const session = useSession()
const view = ref<ActivityFormView | null>(null)
const event = ref<EventDetail | null>(null)
const leaders = ref<MemberSummary[]>([])
const problem = ref('')
const busy = ref(false)
const editing = ref(false)
const note = ref('')
const blank = () => ({
  checklist: [] as string[], notApplicable: [] as string[], risk: null as 'low' | 'medium' | 'high' | null, program: '', transportation: '', leaderInCharge: null as number | null, needsConsent: false,
  emergencyContact: '', international: false, tripSummary: '', tourPermit: false, twoScouter: false,
})
const f = ref(blank())
const filled = ref(false)
const troop = ref({ council: '', area: '', group: '', section: '' })
const editingTroop = ref(false)

onMounted(async () => {
  try {
    ;[view.value, event.value] = await Promise.all([api.form(props.id), api.event(props.id)])
    if (view.value.may.edit && session.seesRoster) leaders.value = (await api.members()).filter((m) => m.kind === 'leader' && m.status === 'active')
    if (!view.value.form && view.value.may.edit) startEditing()
  } catch (e) {
    problem.value = problemText(e)
  }
})

/** Opened from "Fill these in": what is still needed is marked, and the page goes to the first of them. */
const marking = ref(false)
const need = computed(() => (marking.value
  ? { leader: !f.value.leaderInCharge, risk: !f.value.risk, program: !f.value.program.trim(), contact: !f.value.emergencyContact.trim(), two: !f.value.twoScouter, trip: f.value.international && !f.value.tripSummary.trim() }
  : { leader: false, risk: false, program: false, contact: false, two: false, trip: false }))
const needTick = (k: string) => marking.value && !BY_TRACKER.has(k) && !isOut(k) && !f.value.checklist.includes(k)
async function fillIn() {
  startEditing()
  marking.value = true
  await nextTick()
  const first = document.querySelector<HTMLElement>('form .needed')
  first?.scrollIntoView({ block: 'center' })
  first?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true })
}
function startEditing() {
  marking.value = false
  const form = view.value?.form
  const known = view.value?.suggested
  filled.value = !form && !!known
  f.value = form
    ? { ...blank(), ...form, checklist: [...form.checklist], notApplicable: [...form.notApplicable], leaderInCharge: form.leaderInCharge?.id ?? null }
    // A new form starts with what the tracker already knows.
    : { ...blank(), program: known?.program ?? '', risk: known?.risk ?? null, leaderInCharge: known?.leaderInCharge ?? null, emergencyContact: known?.emergencyContact ?? '', needsConsent: known?.risk === 'high' }
  // What the tracker can show is done is ticked for the leader, each with its reason beside it; they untick what is wrong.
  why.value = {}
  for (const k of known?.known ?? []) {
    if (f.value.checklist.includes(k.key) || f.value.notApplicable.includes(k.key)) continue
    ;(k.notApplicable ? f.value.notApplicable : f.value.checklist).push(k.key)
    why.value[k.key] = k.why
  }
  editing.value = true
}
/** What a new form was started with, said in the notice at the top. */
const filledIn = computed(() => {
  const k = view.value?.suggested
  if (!k) return []
  const n = Object.keys(why.value).length
  return [k.program && 'the program (from the event\'s description)', k.leaderInCharge && 'the Scouter in charge', k.risk && 'the risk category', k.emergencyContact && 'the emergency contact at home (from the last form)', n && `${n} checklist ${n === 1 ? 'item' : 'items'}`].filter(Boolean) as string[]
})
const planEmpty = computed(() => !!view.value?.suggested && !view.value.suggested.known.some((k) => k.key === 'hospitallocated' || k.key === 'hazardsidentified'))
/** Why the tracker ticked an item, shown beside it until the leader changes it. */
const why = ref<Record<string, string>>({})
const MAY_NOT_APPLY = new Set<string>(CHECKLIST_MAY_NOT_APPLY)
/** Items the tracker answers itself: nothing to tick. */
const BY_TRACKER = new Set<string>(CHECKLIST_BY_TRACKER)
const TO_ANSWER = ACTIVITY_CHECKLIST.filter(([k]) => !BY_TRACKER.has(k))
const isOut = (k: string) => f.value.notApplicable.includes(k)
function setOut(k: string, out: boolean) {
  delete why.value[k]
  f.value.notApplicable = f.value.notApplicable.filter((x) => x !== k)
  if (out) {
    f.value.notApplicable.push(k)
    f.value.checklist = f.value.checklist.filter((x) => x !== k)
  }
}
const tickAll = (keys: readonly string[]) => { for (const k of keys) if (!BY_TRACKER.has(k) && !isOut(k) && !f.value.checklist.includes(k)) f.value.checklist.push(k) }
const openIn = (keys: readonly string[]) => keys.filter((k) => !BY_TRACKER.has(k) && !isOut(k) && !f.value.checklist.includes(k)).length
const answered = computed(() => TO_ANSWER.filter(([k]) => f.value.checklist.includes(k) || isOut(k)).length)
// Category 3 always needs parents' consent forms.
watch(() => f.value.risk, (risk) => { if (risk === 'high') f.value.needsConsent = true })
const leadersGoing = computed(() => view.value?.attendees.filter((a) => a.kind === 'leader').length ?? 0)
const youthGoing = computed(() => view.value?.attendees.filter((a) => a.kind === 'youth').length ?? 0)
const headingLine = computed(() => (view.value ? [view.value.heading.group, view.value.heading.section, view.value.heading.area, view.value.heading.council].filter(Boolean).join(' · ') : ''))
function editTroop() {
  troop.value = { ...view.value!.heading }
  editingTroop.value = true
}
async function saveTroop() {
  try {
    view.value!.heading = await api.saveTroop(troop.value)
    editingTroop.value = false
  } catch (e) {
    problem.value = problemText(e)
  }
}
const print = () => window.print()
const locked = computed(() => view.value?.form?.status === 'submitted' || view.value?.form?.status === 'approved')

async function run(action: () => Promise<ActivityFormView>) {
  busy.value = true
  problem.value = ''
  try {
    view.value = await action()
    editing.value = false
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
const save = () => {
  if (locked.value && !confirm('Changing it makes it a draft again, to be submitted and approved again. Go ahead?')) return
  const { checklist, notApplicable, risk, program, transportation, leaderInCharge, needsConsent, emergencyContact, international, tripSummary, tourPermit, twoScouter } = f.value
  return run(() => api.saveForm(props.id, { checklist, notApplicable, risk, program, transportation, leaderInCharge, needsConsent, emergencyContact, international, tripSummary, tourPermit, twoScouter }))
}
const submit = () => run(() => api.submitForm(props.id))
async function plan() {
  busy.value = true
  problem.value = ''
  try {
    saveFile(await api.emergencyPlan(props.id, false), `emergency-response-plan-${props.id}-for-approval.pdf`, `/api/events/${props.id}/emergency-plan.pdf?inline=true&contacts=false`)
  } catch (e) {
    problem.value = problemText(e)
  } finally {
    busy.value = false
  }
}
const decide = (approve: boolean) => run(() => api.decideForm(props.id, { approve, note: note.value }))
const ticked = (k: string) => !!view.value?.form?.checklist.includes(k)
const out = (k: string) => !!view.value?.form?.notApplicable.includes(k)
onBeforeUnmount(forgetFile)
const LABEL = new Map<string, string>(ACTIVITY_CHECKLIST)
/** The committee line answers itself from the form's own record. */
const notice = computed(() => {
  const form = view.value?.form
  if (!form?.submitted) return form?.status === 'returned' ? 'sent back: happens again when you submit' : 'happens when you submit'
  if (form.status === 'approved' && form.decided) return `notified ${day(form.submitted.at)}, approved by ${form.decided.by}, ${day(form.decided.at)}`
  return `notified ${day(form.submitted.at)}, waiting for approval`
})
const group = (name: string) => ACTIVITY_CHECKLIST_GROUPS.find(([n]) => n === name)?.[1] ?? []
const scouters = computed(() => view.value?.attendees.filter((a) => a.kind === 'leader') ?? [])
const helpers = computed(() => view.value?.attendees.filter((a) => a.kind !== 'leader' && a.kind !== 'youth') ?? [])
const youth = computed(() => view.value?.attendees.filter((a) => a.kind === 'youth') ?? [])
const inCharge = computed(() => view.value?.attendees.find((a) => a.memberId === view.value?.form?.leaderInCharge?.id))
</script>

<template>
  <p class="no-print"><RouterLink :to="`/events/${id}`">← {{ event?.title ?? 'Event' }}</RouterLink></p>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <template v-if="view && event">
    <div class="heading">
      <h1>Adventure Application Form <span v-if="view.form" class="tag">{{ FORM_STATUS_LABELS[view.form.status] }}</span></h1>
      <span class="no-print row tight">
        <button v-if="view.form && !editing" type="button" class="link" @click="print">Print</button>
        <button v-if="view.may.edit && !editing && view.form" type="button" @click="startEditing">Edit</button>
      </span>
    </div>
    <p class="quiet">
      <template v-if="headingLine">{{ headingLine }}</template><template v-else-if="view.may.troop">Troop details are not set.</template>
      <button v-if="view.may.troop && !editingTroop" type="button" class="link no-print" @click="editTroop">{{ headingLine ? 'Change' : 'Set them' }}</button>
    </p>
    <form v-if="editingTroop" class="form row no-print" @submit.prevent="saveTroop">
      <label>Group<input v-model="troop.group" maxlength="120" /></label>
      <label>Section<input v-model="troop.section" maxlength="120" /></label>
      <label>Area<input v-model="troop.area" maxlength="120" /></label>
      <label>Council<input v-model="troop.council" maxlength="120" /></label>
      <button type="submit">Save</button>
      <button type="button" class="link" @click="editingTroop = false">Cancel</button>
    </form>
    <dl class="facts">
      <dt>Adventure</dt><dd>{{ view.event.title }}</dd>
      <dt>Adventure dates</dt><dd>{{ when(view.event.startsAt, view.event.endsAt, view.event.allDay) }}</dd>
      <dt>Location</dt><dd>{{ view.event.location || '—' }}</dd>
    </dl>
    <p v-if="view.eventChanged" class="problem">The event's date or place has changed since this form was submitted. Edit the form to submit it again.</p>

    <form v-if="editing" class="form" @submit.prevent="save">
      <p v-if="marking" class="notice">What is still needed is marked in red. The marks clear as you fill things in.</p>
      <p v-if="filled" class="notice">
        <template v-if="filledIn.length">Filled in for you: {{ filledIn.join(', ') }}. Check them over.</template><template v-else>Nothing could be filled in from the event.</template>
        <template v-if="planEmpty"> The emergency response plan is empty: <RouterLink :to="`/events/${id}/plan?then=form`">fill it in</RouterLink> first (hospital, risks) and those checklist items are ticked for you.</template>
      </p>
      <div class="row">
        <label v-if="leaders.length" :class="{ needed: need.leader }">Scouter in charge
          <select v-model="f.leaderInCharge"><option :value="null"></option><option v-for="l in leaders" :key="l.id" :value="l.id">{{ l.firstName }} {{ l.lastName }}</option></select>
        </label>
        <div :class="{ needed: need.risk }">
          <span class="label">Risk category</span>
          <div class="segmented" role="radiogroup" aria-label="Risk category">
            <label v-for="(label, key) in RISK_LABELS" :key="key" :class="{ on: f.risk === key }"><input v-model="f.risk" type="radio" :value="key" />{{ label }}</label>
          </div>
        </div>
        <label class="check"><input v-model="f.needsConsent" type="checkbox" :disabled="f.risk === 'high'" /> Consent forms from parents</label>
      </div>
      <p v-if="view.suggested && view.suggested.nights" class="quiet small">{{ view.suggested.nights }} {{ view.suggested.nights === 1 ? 'night' : 'nights' }}: {{ view.suggested.nights >= 3 ? 'three nights or more is the highest category, and needs consent forms' : 'an overnight is at least the middle category' }}.</p>
      <label :class="{ needed: need.program }">Program<textarea v-model="f.program" rows="6" maxlength="20000" /></label>
      <label>Transportation<textarea v-model="f.transportation" rows="2" maxlength="2000" /></label>
      <label :class="{ needed: need.contact }">Emergency contact at home <span class="quiet small">name and phone of someone not on the trip</span><input v-model="f.emergencyContact" maxlength="300" /></label>
      <label class="check" :class="{ needed: need.two }"><input v-model="f.twoScouter" type="checkbox" /> Two Scouters will be present at all times <span class="quiet small">{{ leadersGoing }} {{ leadersGoing === 1 ? 'leader has' : 'leaders have' }} said yes so far</span></label>
      <label class="check"><input v-model="f.international" type="checkbox" /> This trip leaves Canada</label>
      <template v-if="f.international">
        <label :class="{ needed: need.trip }">Summary of the trip<textarea v-model="f.tripSummary" rows="3" maxlength="5000" /></label>
        <label class="check"><input v-model="f.tourPermit" type="checkbox" /> Longer than 3 nights or more than 500 km from home (needs a tour permit)</label>
      </template>
      <fieldset class="checklist">
        <legend>Checklist <span class="count">{{ answered }} of {{ TO_ANSWER.length }}</span></legend>
        <p v-if="Object.keys(why).length" class="quiet small">{{ Object.keys(why).length }} filled in from what the tracker knows, each with its reason. Change any that is wrong.</p>
        <template v-for="[name, keys] in ACTIVITY_CHECKLIST_GROUPS" :key="name">
          <div class="check-head">
            <h3 class="check-group">{{ name }}</h3>
            <button v-if="openIn(keys)" type="button" class="soft small" @click="tickAll(keys)">All of these are in place</button>
            <span v-else class="quiet small">✓ Done</span>
          </div>
          <div v-for="key in keys" :key="key" class="check-row" :class="{ out: isOut(key), needed: needTick(key) }">
            <p v-if="BY_TRACKER.has(key)" class="check auto"><span class="tick">→</span> <span>{{ LABEL.get(key) }}<span class="why"> Happens when you submit: nothing to tick.</span></span></p>
            <label v-else class="check"><input v-model="f.checklist" type="checkbox" :value="key" :disabled="isOut(key)" @change="delete why[key]" /> <span>{{ LABEL.get(key) }}<span v-if="why[key]" class="why"> {{ why[key] }}</span><span v-if="isOut(key)" class="why"> Does not apply.</span></span></label>
            <button v-if="MAY_NOT_APPLY.has(key)" type="button" class="link small" @click="setOut(key, !isOut(key))">{{ isOut(key) ? 'It applies' : 'Does not apply' }}</button>
          </div>
        </template>
      </fieldset>
      <div class="row">
        <button type="submit" :disabled="busy">Save</button>
        <button v-if="view.form" type="button" class="link" @click="editing = false">Cancel</button>
      </div>
    </form>

    <template v-else-if="view.form">
      <p v-if="view.form.status === 'returned'" class="problem">{{ view.form.decided?.note }}</p>
      <dl class="facts">
        <dt>Expected attendance</dt><dd>{{ youthGoing }} youth, {{ leadersGoing }} {{ leadersGoing === 1 ? 'Scouter' : 'Scouters' }}<template v-if="helpers.length">, {{ helpers.length }} {{ helpers.length === 1 ? 'helper' : 'helpers' }}</template></dd>
        <dt>Scouter in charge</dt><dd>{{ view.form.leaderInCharge?.name ?? '—' }}<span v-if="inCharge?.membershipNumber" class="quiet"> · Membership # {{ inCharge.membershipNumber }}</span></dd>
        <dt>Risk category</dt><dd>{{ view.form.risk ? RISK_LABELS[view.form.risk] : '—' }}</dd>
        <template v-if="view.form.international"><dt>International travel</dt><dd>Yes{{ view.form.tourPermit ? ', needs a tour permit' : '' }}</dd></template>
      </dl>

      <section aria-label="Scouters attending">
        <h2>Scouters attending <span class="count">{{ scouters.length }}</span></h2>
        <p v-if="!scouters.length" class="quiet">None has said yes yet.</p>
        <table v-else class="people-list"><tbody><tr v-for="a in scouters" :key="a.memberId"><td>{{ a.name }}</td><td class="quiet">{{ a.membershipNumber ? `Membership # ${a.membershipNumber}` : '' }}</td><td class="quiet">{{ a.firstAid }}</td></tr></tbody></table>
      </section>
      <section v-if="helpers.length" aria-label="Parent and volunteer helpers attending">
        <h2>Parent and volunteer helpers attending <span class="count">{{ helpers.length }}</span></h2>
        <table class="people-list"><tbody><tr v-for="a in helpers" :key="a.memberId"><td>{{ a.name }}</td></tr></tbody></table>
      </section>

      <h2>Communication</h2>
      <ul class="plain-checks">
        <template v-for="key in group('Communication')" :key="key">
          <li v-if="BY_TRACKER.has(key)" :class="{ quiet: !view.form.submitted }"><span class="tick">{{ view.form.submitted ? '✓' : '○' }}</span>{{ LABEL.get(key) }} · {{ notice }}</li>
          <li v-else :class="{ quiet: !ticked(key) }"><span class="tick">{{ ticked(key) ? '✓' : out(key) ? '–' : '○' }}</span>{{ LABEL.get(key) }}<span v-if="out(key)"> · does not apply</span></li>
        </template>
        <li :class="{ quiet: !view.form.needsConsent }"><span class="tick">{{ view.form.needsConsent ? '✓' : '○' }}</span>Parent/Guardian Consent Form needed for each youth (Category 3)</li>
      </ul>

      <h2>Site</h2>
      <ul class="plain-checks"><li v-for="key in group('Site')" :key="key" :class="{ quiet: !ticked(key) }"><span class="tick">{{ ticked(key) ? '✓' : out(key) ? '–' : '○' }}</span>{{ LABEL.get(key) }}<span v-if="out(key)"> · does not apply</span></li></ul>

      <h2>Emergency planning</h2>
      <ul class="plain-checks"><li v-for="key in group('Emergency planning')" :key="key" :class="{ quiet: !ticked(key) }"><span class="tick">{{ ticked(key) ? '✓' : out(key) ? '–' : '○' }}</span>{{ LABEL.get(key) }}<span v-if="out(key)"> · does not apply</span></li></ul>
      <dl class="facts"><dt>Emergency contact at home</dt><dd>{{ view.form.emergencyContact || '—' }}</dd></dl>
      <p v-if="lastFile" class="notice no-print" role="status">Saved to your downloads as <strong>{{ lastFile.name }}</strong>. Cannot find it? <a :href="lastFile.url" target="_blank" rel="noopener">Open it here</a>.</p>
      <p class="no-print"><button type="button" class="soft" :disabled="busy" @click="plan">Emergency response plan (PDF)</button> <RouterLink v-if="view.may.edit" :to="`/events/${id}/plan?then=form`" class="button soft">Edit the plan</RouterLink> <span class="quiet small">The PDF is the copy for approval: the plan without the families' contacts or health details.<template v-if="session.may('private')"> The <RouterLink :to="`/events/${id}/emergency`">leaders' copy with contacts</RouterLink> is separate.</template></span></p>

      <h2>Description of program</h2>
      <div class="prose form-text" v-html="markup(view.form.program || '—')" />

      <h2>Planning and program</h2>
      <ul class="plain-checks"><li v-for="key in group('Planning and program')" :key="key" :class="{ quiet: !ticked(key) }"><span class="tick">{{ ticked(key) ? '✓' : out(key) ? '–' : '○' }}</span>{{ LABEL.get(key) }}<span v-if="out(key)"> · does not apply</span></li></ul>

      <h2>Transportation plan</h2>
      <div class="prose form-text" v-html="markup(view.form.transportation || '—')" />
      <template v-if="view.form.international && view.form.tripSummary"><h2>Summary of the trip</h2><p class="pre form-text">{{ view.form.tripSummary }}</p></template>

      <h2>Sign-off</h2>
      <dl class="facts">
        <dt>Scouter</dt><dd>{{ view.form.submitted ? `Signed and submitted by ${view.form.submitted.by}, ${day(view.form.submitted.at)}` : 'Not signed yet (submitting it is the signature)' }}</dd>
        <dt>Group Commissioner</dt><dd>{{ view.form.decided && view.form.status === 'approved' ? `Approved by ${view.form.decided.by}, ${day(view.form.decided.at)}${view.form.decided.note ? ` · ${view.form.decided.note}` : ''}` : 'Not approved yet' }}</dd>
        <dt>Two-Scouter Rule</dt><dd>{{ view.form.twoScouter ? 'Respected' : 'Not confirmed' }}</dd>
      </dl>
    </template>
    <p v-else class="quiet">None yet.</p>

    <section v-if="!editing || view.form" aria-label="Youth attending" class="youth-attending">
      <h2>Youth attending <span class="count">{{ youth.length }}</span></h2>
      <p v-if="!youth.length" class="quiet">Nobody has said yes yet.</p>
      <table v-else class="people-list">
        <thead><tr><th>Name</th><th>Membership #</th><th v-if="view.form?.needsConsent">Consent form</th></tr></thead>
        <tbody>
          <tr v-for="a in youth" :key="a.memberId">
            <td>{{ a.name }}</td><td class="quiet">{{ a.membershipNumber }}</td>
            <td v-if="view.form?.needsConsent" :class="{ problem: a.consent === 'missing' }">{{ a.consent === 'signed' ? 'Signed' : a.consent === 'missing' ? 'Not yet' : '' }}</td>
          </tr>
        </tbody>
      </table>
      <template v-if="!view.form && (scouters.length || helpers.length)">
        <h2>Scouters attending <span class="count">{{ scouters.length }}</span></h2>
        <table class="people-list"><tbody><tr v-for="a in scouters" :key="a.memberId"><td>{{ a.name }}</td></tr></tbody></table>
      </template>
    </section>

    <template v-if="view.form && !editing">
      <div v-if="view.may.edit && (view.form.status === 'draft' || view.form.status === 'returned')" class="submit-box no-print" :class="{ ready: !view.missing.length }">
        <template v-if="view.missing.length">
          <strong>Not ready to submit yet. Still needed:</strong>
          <ul><li v-for="m in view.missing" :key="m">{{ m }}</li></ul>
          <button type="button" :disabled="busy" @click="fillIn">Fill these in</button>
        </template>
        <template v-else>
          <strong>✓ Everything is filled in.</strong>
          <p class="quiet small">Submitting signs it with your name and sends it to the Group Commissioner for approval.</p>
          <button type="button" :disabled="busy" @click="submit">Sign and submit for approval</button>
        </template>
        <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
      </div>
      <div v-if="view.may.decide" class="decision no-print">
        <p v-if="session.me?.role === 'committee'" class="quiet">The Group Commissioner approves this form. Sign it in their place only when they are away: your name is recorded as signing for them.</p>
        <label>Note<input v-model="note" maxlength="2000" /></label>
        <div class="row">
          <button type="button" :disabled="busy" @click="decide(true)">Approve</button>
          <button type="button" class="link" :disabled="busy" @click="decide(false)">Send back</button>
        </div>
      </div>
    </template>
  </template>
</template>
