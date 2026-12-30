<script setup lang="ts">
// A badge the troop makes up itself: its name, what it is for, its requirements in order, and a picture.
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { BADGE_PICTURE_MAX_BYTES } from 'shared'
import { api, problemText } from '../api'
import { shrinkBadge } from '../lib/shrink'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiInput, UiNotice, UiPageHeading, UiTextarea } from '../ui'

const session = useSession()

const props = defineProps<{ id?: string }>()
const router = useRouter()
const problem = ref('')
const busy = ref(false)
const f = ref({ name: '', purpose: '', retired: false, requirements: [{ text: '' }] as { id?: string; text: string }[] })
const picture = ref<File | null>(null)
const hasImage = ref(false)

onMounted(async () => {
  if (!props.id) return
  try {
    const b = await api.badge(props.id)
    if (!b.mayEdit) return void router.replace(`/badges/${b.id}`)
    f.value = { name: b.name, purpose: b.purpose, retired: b.retired, requirements: b.requirements.map((r) => ({ id: r.id, text: r.text })) }
    hasImage.value = b.hasImage
  } catch (e) {
    problem.value = problemText(e)
  }
})

function move(i: number, by: number) {
  const list = [...f.value.requirements]
  const [r] = list.splice(i, 1)
  list.splice(i + by, 0, r!)
  f.value.requirements = list
}
// A big picture is made smaller first; only one still too big after that is turned away.
async function pick(e: Event) {
  const chosen = (e.target as HTMLInputElement).files?.[0] ?? null
  const file = chosen && (await shrinkBadge(chosen))
  problem.value = file && file.size > BADGE_PICTURE_MAX_BYTES ? `That picture is too big: keep it under ${Math.round(BADGE_PICTURE_MAX_BYTES / 1000)} KB.` : ''
  picture.value = problem.value ? null : file
}
async function save() {
  busy.value = true
  problem.value = ''
  try {
    const input = { name: f.value.name, purpose: f.value.purpose, retired: f.value.retired, requirements: f.value.requirements.filter((r) => r.text.trim()) }
    if (!input.requirements.length) throw new Error('A badge needs at least one requirement.')
    const { id } = props.id ? await api.saveBadge(props.id, input) : await api.addBadge(input)
    if (picture.value) await api.setBadgePicture(id, picture.value)
    await router.replace(`/badges/${id}`)
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
</script>

<template>
  <RouterLink :to="id ? `/badges/${id}` : '/badges'" class="ui-back">← {{ id ? 'Badge' : 'Badges' }}</RouterLink>
  <form class="form" @submit.prevent="save">
    <UiPageHeading :title="id ? `Change ${session.words.unit} badge` : `Add a ${session.words.unit} badge`" />
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <UiInput v-model="f.name" required maxlength="80" label="Name" />
    <UiTextarea v-model="f.purpose" :rows="3" maxlength="4000" label="What it is for" :required="false" />
    <fieldset>
      <legend>Requirements</legend>
      <div v-for="(r, i) in f.requirements" :key="r.id ?? `new-${i}`" class="req-edit">
        <span class="code">{{ i + 1 }}</span>
        <textarea class="ui-input" v-model="r.text" rows="2" maxlength="1000" :aria-label="`Requirement ${i + 1}`" />
        <span class="req-tools">
          <UiButton variant="link" :disabled="i === 0" :aria-label="`Move requirement ${i + 1} up`" @click="move(i, -1)">↑</UiButton>
          <UiButton variant="link" :disabled="i === f.requirements.length - 1" :aria-label="`Move requirement ${i + 1} down`" @click="move(i, 1)">↓</UiButton>
          <UiButton variant="link" :disabled="f.requirements.length === 1" @click="f.requirements.splice(i, 1)">Remove</UiButton>
        </span>
      </div>
      <UiButton variant="soft" :disabled="f.requirements.length >= 40" @click="f.requirements.push({ text: '' })">Add a requirement</UiButton>
    </fieldset>
    <label>Picture <span class="quiet small">{{ hasImage ? 'It has one. Choose a file to replace it.' : 'PNG, JPEG or WebP, square looks best.' }}</span>
      <input type="file" accept="image/png,image/jpeg,image/webp" @change="pick" />
    </label>
    <UiCheck v-if="id" v-model="f.retired">No longer used: hide it from the badge list</UiCheck>
    <div class="row">
      <UiButton type="submit" :disabled="busy">{{ busy ? 'Saving…' : 'Save' }}</UiButton>
    </div>
  </form>
</template>
