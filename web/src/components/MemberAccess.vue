<script setup lang="ts">
// Who signs in for this member: the member themself, and for a youth the family. For administrators.
import { onMounted, reactive, ref, watch } from 'vue'
import { NEEDS_BASIC, withBasic, PERMISSIONS, PERMISSION_LABELS, type MemberAccess } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiInput, UiNotice, ask } from '../ui'

const props = defineProps<{ memberId: number; firstName: string; youth: boolean }>()
const session = useSession()
const access = ref<MemberAccess | null>(null)
const problem = ref('')
const busy = ref(false)
const saved = ref('')
const own = reactive({ email: '', active: true, permissions: [] as string[] })
watch(() => own.permissions, (p) => { const w = withBasic([...p]); if (w.length !== p.length) own.permissions = w })
const add = reactive({ email: '', name: '' })

function take(a: MemberAccess) {
  access.value = a
  Object.assign(own, a.own ? { email: a.own.email, active: a.own.active, permissions: [...a.own.permissions] } : { email: '', active: true, permissions: a.role === 'leader' ? ['basic'] : [] })
}
async function run(what: string, action: () => Promise<MemberAccess>) {
  busy.value = true
  problem.value = ''
  saved.value = ''
  try {
    take(await action())
    saved.value = what
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
onMounted(async () => {
  try {
    take(await api.access(props.memberId))
  } catch (e) {
    problem.value = problemText(e)
  }
})
const saveOwn = () => run('own', async () => {
  const a = await api.saveOwnAccess(props.memberId, { ...own })
  if (a.own?.me) await session.load()
  return a
})
const addFamily = () => run('family', async () => {
  const a = await api.saveFamilyAccess(props.memberId, { email: add.email, name: add.name, active: true })
  Object.assign(add, { email: '', name: '' })
  return a
})
const setFamily = (email: string, active: boolean) => run('family', () => api.saveFamilyAccess(props.memberId, { email, name: '', active }))
const removeFamily = async (email: string) => (await ask({ title: `Remove ${email} from ${props.firstName}?`, body: `They will no longer see ${props.firstName} or get messages about them.`, yes: 'Remove', danger: true })) && run('family', () => api.removeFamilyAccess(props.memberId, email))
</script>

<template>
  <section v-if="access" class="access" aria-label="Sign-in">
    <h2>Sign-in</h2>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <form class="form" @submit.prevent="saveOwn">
      <p v-if="!access.own" class="quiet">{{ firstName }} cannot sign in yet. Enter their Google address to let them.</p>
      <div class="row">
        <UiInput v-model="own.email" type="email" required maxlength="200" autocomplete="off" :label="`${firstName}'s Google address`" />
        <UiCheck v-model="own.active">Can sign in</UiCheck>
      </div>
      <fieldset v-if="access.role === 'leader'">
        <legend>May</legend>
        <label v-for="p in PERMISSIONS.filter((x) => x !== 'studio' || session.studioHere)" :key="p" class="ui-check"><input v-model="own.permissions" type="checkbox" :value="p" :disabled="p === 'basic' && own.permissions.some((x) => NEEDS_BASIC.includes(x))" /><span>{{ PERMISSION_LABELS[p] }}</span></label>
      </fieldset>
      <div class="row">
        <UiButton type="submit" :disabled="busy">{{ access.own ? 'Save sign-in' : 'Let them sign in' }}</UiButton>
        <span v-if="saved === 'own'" class="quiet" role="status">Saved.</span>
      </div>
    </form>

    <template v-if="youth">
      <h3>Parents and guardians</h3>
      <p class="quiet small">Each address sees {{ firstName }}, gets messages about them, and can sign in.</p>
      <ul v-if="access.family.length" class="family-list">
        <li v-for="f in access.family" :key="f.email">
          <span class="grow"><strong>{{ f.name || f.email }}</strong><span v-if="f.name" class="quiet small under">{{ f.email }}</span><span v-if="f.others.length" class="quiet small under">Also for {{ f.others.join(', ') }}</span></span>
          <label class="ui-check"><input type="checkbox" :checked="f.active" :disabled="busy" @change="setFamily(f.email, ($event.target as HTMLInputElement).checked)" /><span>Can sign in</span></label>
          <UiButton variant="link" :disabled="busy" @click="removeFamily(f.email)">Remove</UiButton>
        </li>
      </ul>
      <p v-else class="quiet">None yet.</p>
      <form class="form row" @submit.prevent="addFamily">
        <UiInput v-model="add.email" type="email" required maxlength="200" autocomplete="off" label="Add a parent's Google address" />
        <UiInput v-model="add.name" maxlength="120" label="Their name" :required="false" />
        <UiButton type="submit" :disabled="busy">Add</UiButton>
      </form>
    </template>
    <p class="quiet small">A new address also has to be added to the Cloudflare allow list before Google sign-in works.</p>
  </section>
  <UiNotice v-else-if="problem" tone="problem">{{ problem }}</UiNotice>
</template>
