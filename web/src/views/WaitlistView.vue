<script setup lang="ts">
// The waiting list of the section in view: who has asked for a place, since when, and whether one has been offered.
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { WAITLIST_STATUS_LABELS, type Waitlist, type WaitlistInput } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'
import { useSession } from '../stores/session'
import { UiButton, UiEmpty, UiField, UiInput, UiNotice, UiPageHeading, UiTag, UiTextarea, ask, toast } from '../ui'

const session = useSession()
const router = useRouter()
const w = ref<Waitlist | null>(null)
const problem = ref('')
const busy = ref(false)
onMounted(async () => { try { w.value = await api.waitlist() } catch (e) { problem.value = problemText(e) } })
async function run(action: () => Promise<Waitlist>, said: string) {
  busy.value = true; problem.value = ''
  try { w.value = await action(); toast(said); return true } catch (e) { problem.value = problemText(e); return false } finally { busy.value = false }
}
type Entry = Waitlist['entries'][number]
const waiting = computed(() => w.value?.entries.filter((e) => e.status !== 'joined') ?? [])
const joined = computed(() => w.value?.entries.filter((e) => e.status === 'joined') ?? [])
const age = (born: string | null) => { if (!born) return ''; const t = today(); let n = Number(t.slice(0, 4)) - Number(born.slice(0, 4)); if (t.slice(5) < born.slice(5)) n--; return `${n}` }
/** Whether the signed-in person sees how to reach families: only then is the contact part of the form shown and sent. */
const seesContact = computed(() => !!w.value?.entries.some((e) => e.contact) || (!!w.value?.may.change && session.may('private')))

const editing = ref<number | 'new' | null>(null)
const blank = () => ({ firstName: '', lastName: '', birthdate: '', askedOn: today(), name: '', email: '', phone: '', notes: '', status: 'waiting' as 'waiting' | 'offered' })
const f = reactive(blank())
function edit(e?: Entry) {
  Object.assign(f, e ? { firstName: e.firstName, lastName: e.lastName, birthdate: e.birthdate ?? '', askedOn: e.askedOn, name: e.contact?.name ?? '', email: e.contact?.email ?? '', phone: e.contact?.phone ?? '', notes: e.notes, status: e.status === 'offered' ? 'offered' : 'waiting' } : blank())
  editing.value = e?.id ?? 'new'
}
const input = (status = f.status): WaitlistInput => ({
  firstName: f.firstName, lastName: f.lastName, birthdate: f.birthdate || null, askedOn: f.askedOn, notes: f.notes, status,
  ...(seesContact.value ? { contact: { name: f.name, email: f.email, phone: f.phone } } : {}),
})
async function save() {
  const id = editing.value
  if (await run(() => (id === 'new' ? api.addWaiting(input()) : api.saveWaiting(id as number, input())), 'Saved.')) editing.value = null
}
const offer = (e: Entry, on: boolean) => run(() => api.saveWaiting(e.id, {
  firstName: e.firstName, lastName: e.lastName, birthdate: e.birthdate, askedOn: e.askedOn, notes: e.notes, status: on ? 'offered' : 'waiting',
  ...(e.contact ? { contact: e.contact } : {}),
}), on ? 'Marked as offered a place.' : 'Back to waiting.')
async function join(e: Entry) {
  if (!(await ask({ title: `${e.firstName} has a place?`, body: `${e.firstName} ${e.lastName} becomes a member of ${session.section?.name ?? 'the section'}. You can add the rest of their details on their page.`, yes: 'Add as a member' }))) return
  busy.value = true; problem.value = ''
  try { const { memberId } = await api.joinWaiting(e.id); toast(`${e.firstName} is a member.`); await router.push(`/members/${memberId}`) } catch (err) { problem.value = problemText(err) }
  busy.value = false
}
const remove = async (e: Entry) => { if (await ask({ title: `Take ${e.firstName} ${e.lastName} off the list?`, body: 'The entry is removed.', yes: 'Remove', danger: true })) void run(() => api.removeWaiting(e.id), 'Removed.') }
</script>

<template>
  <UiPageHeading :title="`Waiting list${session.inSection}`" :back="{ to: '/members', label: 'Members' }">
    <UiButton v-if="w?.may.change && editing === null" @click="edit()">Add to the list</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <form v-if="editing !== null" class="form" @submit.prevent="save">
    <div class="row">
      <UiInput v-model="f.firstName" label="First name" maxlength="80" />
      <UiInput v-model="f.lastName" label="Last name" maxlength="80" :required="false" />
      <UiInput v-model="f.birthdate" label="Born" type="date" :required="false" />
      <UiInput v-model="f.askedOn" label="Asked on" type="date" />
    </div>
    <fieldset v-if="seesContact">
      <legend>How to reach the family</legend>
      <div class="row">
        <UiInput v-model="f.name" label="Parent or guardian" maxlength="120" :required="false" />
        <UiInput v-model="f.email" label="Email" type="email" maxlength="200" :required="false" />
        <UiInput v-model="f.phone" label="Phone" type="tel" maxlength="40" :required="false" />
      </div>
    </fieldset>
    <UiTextarea v-model="f.notes" label="Notes" :rows="2" maxlength="1000" :required="false" />
    <UiField v-if="editing !== 'new'" v-slot="fl" label="Status"><select :id="fl.id" v-model="f.status" class="ui-input"><option value="waiting">Waiting</option><option value="offered">Place offered</option></select></UiField>
    <div class="row">
      <UiButton type="submit" :busy="busy">Save</UiButton>
      <UiButton variant="link" @click="editing = null">Cancel</UiButton>
    </div>
  </form>
  <template v-if="w">
    <UiEmpty v-if="!waiting.length && editing === null" title="Nobody is waiting">Add a child here when the section is full, and offer a place when one opens.</UiEmpty>
    <div v-for="(e, i) in waiting" :key="e.id" class="task-card">
      <div class="heading">
        <strong>{{ i + 1 }}. {{ e.firstName }} {{ e.lastName }} <UiTag v-if="e.status === 'offered'" tone="warn">{{ WAITLIST_STATUS_LABELS.offered }}</UiTag></strong>
        <span class="quiet small">asked {{ day(`${e.askedOn}T12:00:00`) }}</span>
      </div>
      <p class="quiet"><template v-if="e.birthdate">Age {{ age(e.birthdate) }} · </template><template v-if="e.contact && (e.contact.name || e.contact.email || e.contact.phone)">{{ [e.contact.name, e.contact.email, e.contact.phone].filter(Boolean).join(' · ') }}</template></p>
      <p v-if="e.notes">{{ e.notes }}</p>
      <div v-if="w.may.change" class="row no-print">
        <UiButton :disabled="busy" @click="join(e)">They have a place</UiButton>
        <UiButton variant="soft" :disabled="busy" @click="offer(e, e.status !== 'offered')">{{ e.status === 'offered' ? 'Back to waiting' : 'Place offered' }}</UiButton>
        <UiButton variant="link" @click="edit(e)">Change</UiButton>
        <UiButton variant="link" :disabled="busy" @click="remove(e)">Remove</UiButton>
      </div>
    </div>
    <details v-if="joined.length" class="no-print">
      <summary>Joined from the list ({{ joined.length }})</summary>
      <ul class="plain-list"><li v-for="e in joined" :key="e.id"><RouterLink v-if="e.memberId" :to="`/members/${e.memberId}`">{{ e.firstName }} {{ e.lastName }}</RouterLink><template v-else>{{ e.firstName }} {{ e.lastName }}</template> <span class="quiet small">asked {{ day(`${e.askedOn}T12:00:00`) }}</span></li></ul>
    </details>
  </template>
</template>
