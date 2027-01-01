<script setup lang="ts">
// Who can sign in and what each may do.
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { staff, LEADER_PERMISSIONS, NEEDS_BASIC, withBasic, PERMISSIONS, PERMISSION_LABELS, ROLE_NAMES, type MemberSummary, type PersonInput, type PersonRow, type Role } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiField, UiInput, UiNotice, UiPageHeading, UiTextarea } from '../ui'

const session = useSession()
const people = ref<PersonRow[]>([])
const families = ref<{ email: string; youth: string[] }[]>([])
const members = ref<MemberSummary[]>([])
const problem = ref('')
const busy = ref(false)
const editing = ref<number | 'new' | null>(null)
const ROLES = Object.keys(ROLE_NAMES) as Role[]
/** What a leader has beyond what every leader has. */
const extras = (permissions: string[]) => permissions.filter((x) => x !== 'senior' && !(LEADER_PERMISSIONS as readonly string[]).includes(x)).map((x) => PERMISSION_LABELS[x as keyof typeof PERMISSION_LABELS]).join(' · ')
const blank = (): PersonInput => ({ email: '', name: '', role: 'leader', memberId: 0, permissions: [], active: true, otherEmails: [] })
/** Other addresses the person signs in with, typed one a line. */
const others = ref('')
const f = reactive<PersonInput>(blank())
watch(() => f.permissions, (p) => { const w = withBasic([...p]); if (w.length !== p.length) f.permissions = w })

async function load() {
  ;[people.value, families.value, members.value] = await Promise.all([api.people(), api.familiesWithoutSignIn(), api.members()])
}
async function run(action: () => Promise<unknown>) {
  busy.value = true
  problem.value = ''
  try {
    await action()
    await load()
    editing.value = null
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
onMounted(() => run(async () => {}))

function start(p?: PersonRow, preset?: Partial<PersonInput>) {
  Object.assign(f, p ? { email: p.email, name: p.name, role: p.role, memberId: p.member?.id ?? 0, permissions: [...p.permissions], active: p.active } : { ...blank(), ...preset })
  others.value = p ? p.otherEmails.join('\n') : ''
  editing.value = p ? p.id : 'new'
  problem.value = ''
}
// A change to my own entry shows in the menu at once.
const save = () => run(async () => {
  const mine = editing.value === session.me?.id
  const input = { ...f, otherEmails: others.value.split(/[\s,]+/).map((e) => e.trim()).filter(Boolean) }
  await (editing.value === 'new' ? api.addPerson(input) : api.savePerson(editing.value as number, input))
  if (mine) await session.load()
})
const OFF_ROSTER: Role[] = ['commissioner', 'committee', 'leader']
// A family address from the roster becomes a parent's sign-in in one step.
const letIn = (x: { email: string; youth: string[] }) => run(() => api.addPerson({ email: x.email, name: `Parent of ${x.youth.map((y) => y.split(' ')[0]).join(', ')}`, role: 'parent', memberId: 0, permissions: [], active: true }))
const groups = computed(() => ROLES.map((role) => ({ role, list: people.value.filter((p) => p.role === role) })).filter((g) => g.list.length))
/** Roster members a sign-in can be: leaders for a leader, youth for a youth. */
const linkable = computed(() => members.value.filter((m) => m.status === 'active' && (f.role === 'youth' ? m.kind === 'youth' : f.role === 'leader' ? m.kind === 'leader' : false)))
</script>

<template>
  <UiPageHeading title="Sign-ins">
    <UiButton v-if="editing === null" @click="start(undefined, { role: 'commissioner', permissions: [] })">Add someone not on the roster</UiButton>
  </UiPageHeading>
  <p class="quiet">Everyone who can sign in with their Google account, and what each may do. A leader's or youth's sign-in is set on their own page under Members; a parent is added on their youth's page. A new address must also be added to the Cloudflare allow list.</p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

  <form v-if="editing !== null" class="form person-form" @submit.prevent="save">
    <h2>{{ editing === 'new' ? 'Add someone not on the roster' : f.name }}</h2>
    <div class="row">
      <UiInput v-model="f.email" type="email" required maxlength="200" autocomplete="off" label="Google address" />
      <UiInput v-model="f.name" required maxlength="120" label="Name" />
    </div>
    <UiTextarea v-model="others" :rows="2" autocomplete="off" label="Other addresses this person signs in with, one a line" :required="false" />
    <p class="quiet small">For someone who cannot use their main address everywhere. Each one signs in as the same person, with the same access, and must also be on the Cloudflare allow list.</p>
    <div class="row">
      <UiField v-slot="fl" label="Role"><select :id="fl.id" class="ui-input" v-model="f.role" @change="f.memberId = 0">
          <option v-for="r in editing === 'new' ? OFF_ROSTER : ROLES" :key="r" :value="r">{{ ROLE_NAMES[r] }}</option>
        </select></UiField>
      <UiField v-if="editing !== 'new' && linkable.length" v-slot="fl" label="On the roster as"><select :id="fl.id" class="ui-input" v-model.number="f.memberId">
          <option :value="0">Nobody</option>
          <option v-for="m in linkable" :key="m.id" :value="m.id">{{ m.firstName }} {{ m.lastName }}</option>
        </select></UiField>
      <UiCheck v-model="f.active">Can sign in</UiCheck>
    </div>
    <fieldset v-if="f.role === 'leader'">
      <legend>Level</legend>
      <label class="ui-check"><input type="radio" :checked="!f.permissions.includes('senior')" @change="f.permissions = f.permissions.filter((x) => x !== 'senior')" /><span>Scouter</span></label>
      <label class="ui-check"><input type="radio" :checked="f.permissions.includes('senior')" @change="f.permissions = [...f.permissions.filter((x) => x !== 'senior'), 'senior']" /><span>Senior Scouter</span></label>
    </fieldset>
    <fieldset v-if="staff(f.role)">
      <legend>{{ f.role === 'leader' ? 'May also' : 'May' }}</legend>
      <label v-for="p in PERMISSIONS.filter((x) => x !== 'senior' && (x !== 'studio' || session.studioHere) && (f.role !== 'leader' || !(LEADER_PERMISSIONS as readonly string[]).includes(x)))" :key="p" class="ui-check"><input v-model="f.permissions" type="checkbox" :value="p" :disabled="p === 'basic' && f.permissions.some((x) => NEEDS_BASIC.includes(x))" /><span>{{ PERMISSION_LABELS[p] }}</span></label>
    </fieldset>
    <p v-else-if="f.role === 'parent'" class="quiet small">A parent sees the youth whose family addresses include this one (set on each youth's page).</p>
    <p v-else-if="f.role === 'commissioner'" class="quiet small">Sees and approves Adventure Application Forms, and the calendar and badges. No roster or private details.</p>
    <p v-else-if="f.role === 'committee'" class="quiet small">Sees what the Group Commissioner sees and may approve Adventure Application Forms too, for when the Commissioner is away. No roster or private details.</p>
    <div class="row">
      <UiButton type="submit" :disabled="busy">Save</UiButton>
      <UiButton variant="link" @click="editing = null">Cancel</UiButton>
    </div>
  </form>

  <section v-for="g in groups" :key="g.role" :aria-label="ROLE_NAMES[g.role]">
    <h2>{{ ROLE_NAMES[g.role] }}{{ g.role === 'commissioner' || g.role === 'committee' ? '' : 's' }} <span class="count">{{ g.list.length }}</span></h2>
    <table class="stacked">
      <tbody>
        <tr v-for="p in g.list" :key="p.id" :class="{ inactive: !p.active }">
          <td class="who-cell"><strong>{{ p.name }}</strong><span v-if="p.id === session.me?.id" class="quiet small"> (you)</span><div class="quiet small">{{ p.email }}<template v-for="o in p.otherEmails" :key="o"><br />also {{ o }}</template></div></td>
          <td class="small">
            <template v-if="!p.active">Cannot sign in</template>
            <template v-else-if="p.role === 'leader'">{{ extras(p.permissions) }}</template>
            <template v-else-if="staff(p.role) && p.permissions.length">{{ PERMISSIONS.every((x) => x === 'tester' || x === 'studio' || p.permissions.includes(x)) ? 'Everything' : p.permissions.map((x) => PERMISSION_LABELS[x as keyof typeof PERMISSION_LABELS]).join(' · ') }}</template>
            <template v-else-if="p.member">{{ p.member.name }}</template>
          </td>
          <td><RouterLink v-if="p.member" :to="`/members/${p.member.id}`">{{ p.member.name.split(' ')[0] }}'s page</RouterLink><UiButton v-else variant="link" @click="start(p)">Change</UiButton></td>
        </tr>
      </tbody>
    </table>
  </section>

  <section v-if="families.length" aria-label="Family addresses without a sign-in">
    <h2>Family addresses that cannot sign in yet <span class="count">{{ families.length }}</span></h2>
    <table class="stacked">
      <tbody>
        <tr v-for="x in families" :key="x.email">
          <td>{{ x.email }}<div class="quiet small">{{ x.youth.join(', ') }}</div></td>
          <td><UiButton variant="link" :disabled="busy" @click="letIn(x)">Let them sign in</UiButton></td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
