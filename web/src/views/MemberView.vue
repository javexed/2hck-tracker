<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  ROLE_LABELS, STATUS_LABELS, UNIFORM_SIZES,
  type MemberDetail, type MemberInput, type MemberKind, type MemberRole, type Patrol, type PrivateDetail,
} from 'shared'
import { api, problemText } from '../api'
import MemberProgress from '../components/MemberProgress.vue'
import MemberFees from '../components/MemberFees.vue'
import MemberAccess from '../components/MemberAccess.vue'
import MemberNotes from '../components/MemberNotes.vue'
import MemberPhoto from '../components/MemberPhoto.vue'
import { useSession } from '../stores/session'
import { day } from '../lib/dates'
import { toast } from '../lib/toast'
import { UiButton, UiCheck, UiField, UiInput, UiNotice, UiPageHeading, ask } from '../ui'

const props = defineProps<{ id?: number }>()
const router = useRouter()
const session = useSession()

const KIND_OF: Record<MemberRole, MemberKind> = {
  scout: 'youth', troop_leader: 'youth', friend: 'youth', u18_scouter: 'youth',
  scouter: 'leader', contact_scouter: 'leader', parent: 'parent', other: 'other',
}
const DETAIL_LABELS: Record<PrivateDetail['kind'], string> = {
  phone: 'Phone', address: 'Address', healthnotes: 'Health notes', allergies: 'Allergies', diet: 'Diet',
}

const blank = (): MemberInput => ({
  firstName: '', lastName: '', kind: 'youth', role: 'scout', patrolId: null, status: 'active',
  birthdate: null, joinedOn: null, leftOn: null, scoutingSince: null, membershipNumber: null, photoConsent: false, uniformSize: '',
  emails: [], privateDetails: [],
})

const member = ref<MemberDetail | null>(null)
const form = ref<MemberInput>(blank())
const patrols = ref<Patrol[]>([])
const editing = ref(props.id === undefined)
const problem = ref('')
const busy = ref(false)

const scout = computed(() => session.me?.role === 'youth')
const canEdit = computed(() => session.editsRoster)
/** A parent, for their own youth: contact and health details only. */
const familyEdit = computed(() => !canEdit.value && !!member.value?.familyEdit)
const canEditPrivate = computed(() => familyEdit.value || canEdit.value && (props.id === undefined ? session.may('private') : member.value?.privateDetails !== null))
const patrolName = computed(() => patrols.value.find((p) => p.id === member.value?.patrolId)?.name)

/** A plain copy to edit: the shown member stays as saved until Save. */
function toForm(m: MemberDetail): MemberInput {
  const { id: _id, familyEdit: _f, stays: _s, privateDetails, ...rest } = JSON.parse(JSON.stringify(m)) as MemberDetail
  return privateDetails ? { ...rest, privateDetails } : rest
}

onMounted(async () => {
  try {
    patrols.value = await api.patrols()
    if (props.id !== undefined) {
      member.value = await api.member(props.id)
      form.value = toForm(member.value)
    }
  } catch (e) {
    problem.value = problemText(e)
  }
})

function edit() {
  if (member.value) form.value = toForm(member.value)
  editing.value = true
}

function cancel() {
  if (props.id === undefined) return router.push('/members')
  editing.value = false
  problem.value = ''
}

async function save() {
  busy.value = true
  problem.value = ''
  const f = form.value
  const input: MemberInput = {
    ...f,
    kind: KIND_OF[f.role],
    membershipNumber: f.membershipNumber || null,
    birthdate: f.birthdate || null, joinedOn: f.joinedOn || null, leftOn: f.leftOn || null, scoutingSince: f.scoutingSince || null,
    emails: f.emails.filter((e) => e.email.trim()).map((e) => ({ ...e, email: e.email.trim() })),
  }
  if (canEditPrivate.value) input.privateDetails = (f.privateDetails ?? []).filter((d) => d.value.trim())
  else delete input.privateDetails
  try {
    if (familyEdit.value && props.id !== undefined) {
      member.value = await api.saveFamilyDetails(props.id, { photoConsent: f.photoConsent, uniformSize: f.uniformSize ?? '', privateDetails: (f.privateDetails ?? []).filter((d) => d.value.trim()) })
    } else if (props.id === undefined) {
      const added = await api.addMember(input)
      await router.replace(`/members/${added.id}`)
      member.value = added
    } else {
      member.value = await api.saveMember(props.id, input)
    }
    editing.value = false
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}

// A Scouter who also helps in another section: added there, or taken off again.
const adult = computed(() => member.value?.kind === 'leader' || member.value?.kind === 'other')
const KEYS = computed(() => Object.fromEntries(session.sections.map((s) => [s.id, s.key])) as Record<number, string>)
const elsewhere = computed(() => session.sections.filter((s) => !member.value?.stays?.some((x) => x.sectionId === s.id)))
async function join(e: Event) {
  const pick = e.target as HTMLSelectElement
  const to = Number(pick.value)
  pick.value = ''
  if (!to || !member.value) return
  busy.value = true
  try { member.value.stays = await api.addToSection(member.value.id, to); toast(`Added to ${session.sections.find((s) => s.id === to)?.name}.`) } catch (x) { problem.value = problemText(x) }
  busy.value = false
}
async function leave(sectionId: number, name: string) {
  if (!member.value || !(await ask({ title: `Take ${member.value.firstName} off ${name}?`, body: 'Their record and history stay.', yes: 'Take off' }))) return
  busy.value = true
  try { member.value.stays = await api.removeFromSection(member.value.id, sectionId); toast(`Taken off ${name}.`) } catch (x) { problem.value = problemText(x) }
  busy.value = false
}

/** A date kept without a time, as people read it. */
const asDay = (d: string) => day(`${d}T12:00:00`)
const addDetail = (kind: PrivateDetail['kind']) => (form.value.privateDetails ??= []).push({ kind, label: '', value: '' })
</script>

<template>
  <p v-if="!scout"><RouterLink to="/members">← {{ session.seesRoster ? 'Members' : 'My family' }}</RouterLink></p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

  <template v-if="!editing && member">
    <UiPageHeading :title="scout ? 'My badges' : `${member.firstName} ${member.lastName}`">
      <template #icon><MemberPhoto :key="`photo-${member.id}`" :member-id="member.id" :has="!!member.hasPhoto" :may-change="!!member.photoEdit" /></template>
      <UiButton v-if="canEdit" @click="edit">Edit</UiButton>
      <UiButton v-else-if="familyEdit" @click="edit">Update contact and health details</UiButton>
    </UiPageHeading>
    <MemberProgress v-if="scout" own :key="member.id" :member-id="member.id" />
    <component :is="scout ? 'details' : 'div'" class="about">
    <summary v-if="scout">My details</summary>
    <dl class="facts">
      <dt>Role</dt><dd>{{ session.roleLabel(member.role) }}</dd>
      <template v-if="patrolName"><dt>{{ session.names.group }}</dt><dd>{{ patrolName }}</dd></template>
      <template v-if="member.stays && (member.stays.length > 1 || adult)">
        <dt>{{ adult ? 'Helps in' : 'In' }}</dt>
        <dd class="stays">
          <span v-for="s in member.stays" :key="s.sectionId" class="tag stay" :data-section="KEYS[s.sectionId]">{{ s.name }}<UiButton v-if="!s.home" variant="link" :disabled="busy" :aria-label="`Take ${member.firstName} off ${s.name}`" @click="leave(s.sectionId, s.name)">×</UiButton></span>
          <select v-if="adult && elsewhere.length" class="ui-input short" aria-label="Add to another section" :disabled="busy" @change="join($event)">
            <option value="">Also helps in…</option>
            <option v-for="s in elsewhere" :key="s.id" :value="s.id">{{ s.name }}</option>
          </select>
        </dd>
      </template>
      <template v-if="member.status !== 'active'"><dt>Status</dt><dd>{{ STATUS_LABELS[member.status] }}</dd></template>
      <template v-if="member.birthdate"><dt>Born</dt><dd>{{ asDay(member.birthdate) }}</dd></template>
      <template v-if="member.joinedOn"><dt>Joined</dt><dd>{{ asDay(member.joinedOn) }}</dd></template>
      <template v-if="member.leftOn"><dt>Left</dt><dd>{{ asDay(member.leftOn) }}</dd></template>
      <template v-if="member.scoutingSince"><dt>In Scouting since</dt><dd>{{ asDay(member.scoutingSince) }}</dd></template>
      <template v-if="member.membershipNumber"><dt>Membership no.</dt><dd>{{ member.membershipNumber }}</dd></template>
      <template v-if="member.registration"><dt>MyScouts</dt><dd>{{ [member.registration.status, member.registration.year, member.registration.renewedNextYear === true ? 'renewed for next year' : member.registration.renewedNextYear === false ? 'not renewed for next year' : ''].filter(Boolean).join(', ') }} <span class="quiet">(as of {{ member.registration.seenOn }})</span></dd></template>
      <template v-if="member.kind === 'youth'"><dt>Photo consent</dt><dd>{{ member.photoConsent ? 'Yes' : 'No' }}</dd></template>
      <template v-if="member.uniformSize"><dt>Uniform size</dt><dd>{{ member.uniformSize }}</dd></template>
      <template v-if="member.emails.length">
        <dt>Email</dt>
        <dd><div v-for="e in member.emails" :key="e.email">{{ e.email }}</div></dd>
      </template>
      <template v-for="(d, i) in member.privateDetails ?? []" :key="i">
        <dt>{{ d.label || DETAIL_LABELS[d.kind] }}</dt><dd class="multiline">{{ d.value }}</dd>
      </template>
    </dl>
    </component>
    <MemberProgress v-if="!scout" :key="member.id" :member-id="member.id" />
    <p v-if="member.kind === 'youth'" class="no-print"><RouterLink :to="`/members/${member.id}/record?year=now`">Year in review</RouterLink> · <RouterLink :to="`/members/${member.id}/record`">Scouting record, to print or take to another group</RouterLink></p>
    <MemberFees :key="`fees-${member.id}`" :member-id="member.id" />
    <MemberNotes v-if="member.seesNotes" :key="`notes-${member.id}`" :member-id="member.id" />
    <MemberAccess v-if="session.editsRoster" :key="`access-${member.id}`" :member-id="member.id" :first-name="member.firstName" :youth="member.kind === 'youth'" />
  </template>

  <form v-else-if="editing" class="form" @submit.prevent="save">
    <UiPageHeading :title="props.id === undefined ? `Add member${session.inSection}` : familyEdit ? `${form.firstName}: contact and health details` : 'Edit member'" />
    <template v-if="!familyEdit">
    <div class="row">
      <UiInput v-model="form.firstName" required maxlength="80" label="First name" />
      <UiInput v-model="form.lastName" maxlength="80" label="Last name" :required="false" />
    </div>
    <div class="row">
      <UiField v-slot="fl" label="Role"><select :id="fl.id" class="ui-input" v-model="form.role">
          <option v-for="(_label, role) in ROLE_LABELS" :key="role" :value="role">{{ session.roleLabel(role) }}</option>
        </select></UiField>
      <UiField v-if="KIND_OF[form.role] === 'youth' && patrols.length" v-slot="fl" label="Patrol"><select :id="fl.id" class="ui-input" v-model="form.patrolId">
          <option :value="null">None</option>
          <option v-for="p in patrols" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select></UiField>
      <UiField v-slot="fl" label="Status"><select :id="fl.id" class="ui-input" v-model="form.status">
          <option v-for="(label, status) in STATUS_LABELS" :key="status" :value="status">{{ label }}</option>
        </select></UiField>
    </div>
    <div class="row">
      <UiInput v-if="KIND_OF[form.role] === 'youth'" v-model="form.birthdate" type="date" label="Born" :required="false" />
      <UiInput v-model="form.joinedOn" type="date" label="Joined" :required="false" />
      <UiInput v-if="form.status !== 'active'" v-model="form.leftOn" type="date" label="Left" :required="false" />
      <UiInput v-model="form.scoutingSince" type="date" label="In Scouting since" :required="false" />
    </div>
    <div class="row">
      <UiInput v-model="form.membershipNumber" maxlength="40" label="Membership no." :required="false" />
      <UiField v-slot="fl" label="Uniform size"><select :id="fl.id" class="ui-input" v-model="form.uniformSize">
          <option value="">Not said</option>
          <option v-if="form.uniformSize && !(UNIFORM_SIZES as readonly string[]).includes(form.uniformSize)" :value="form.uniformSize">{{ form.uniformSize }}</option>
          <option v-for="u in UNIFORM_SIZES" :key="u" :value="u">{{ u }}</option>
        </select></UiField>
      <UiCheck v-if="KIND_OF[form.role] === 'youth'" v-model="form.photoConsent">Photo consent</UiCheck>
    </div>

    <fieldset>
      <legend>Email</legend>
      <div v-for="(e, i) in form.emails" :key="i" class="row tight">
        <input class="ui-input" v-model="e.email" type="email" aria-label="Email" maxlength="200" />
        <UiCheck v-if="session.may('private')" v-model="e.private">Private</UiCheck>
        <UiButton variant="link" @click="form.emails.splice(i, 1)">Remove</UiButton>
      </div>
      <UiButton variant="link" @click="form.emails.push({ email: '', private: false })">Add email</UiButton>
    </fieldset>

    </template>
    <template v-else>
      <UiCheck v-model="form.photoConsent">Photo consent</UiCheck>
      <div class="row"><UiField v-slot="fl" label="Uniform size"><select :id="fl.id" class="ui-input" v-model="form.uniformSize">
          <option value="">Not said</option>
          <option v-if="form.uniformSize && !(UNIFORM_SIZES as readonly string[]).includes(form.uniformSize)" :value="form.uniformSize">{{ form.uniformSize }}</option>
          <option v-for="u in UNIFORM_SIZES" :key="u" :value="u">{{ u }}</option>
        </select></UiField></div>
    </template>

    <fieldset v-if="canEditPrivate">
      <legend>{{ familyEdit ? 'Phone numbers, address, health, allergies, diet' : 'Private details' }}</legend>
      <div v-for="(d, i) in form.privateDetails" :key="i" class="row tight">
        <span class="kind">{{ DETAIL_LABELS[d.kind] }}</span>
        <textarea class="ui-input" v-if="d.kind !== 'phone'" v-model="d.value" rows="2" :aria-label="DETAIL_LABELS[d.kind]" maxlength="2000" />
        <input class="ui-input" v-else v-model="d.value" type="tel" aria-label="Phone" maxlength="40" />
        <input v-model="d.label" placeholder="Label" aria-label="Label" maxlength="80" class="ui-input short" />
        <UiButton variant="link" @click="form.privateDetails!.splice(i, 1)">Remove</UiButton>
      </div>
      <div class="row tight">
        <UiButton v-for="(label, kind) in DETAIL_LABELS" :key="kind" variant="link" @click="addDetail(kind)">Add {{ label.toLowerCase() }}</UiButton>
      </div>
    </fieldset>

    <div class="row">
      <UiButton type="submit" :disabled="busy">{{ busy ? 'Saving…' : 'Save' }}</UiButton>
      <UiButton variant="link" @click="cancel">Cancel</UiButton>
    </div>
  </form>
</template>
