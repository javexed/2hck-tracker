<script setup lang="ts">
// A badge the troop makes up itself: its name, what it is for, its requirements in order, and a picture.
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { BADGE_PICTURE_MAX_BYTES } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'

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
function pick(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0] ?? null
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
  <p><RouterLink :to="id ? `/badges/${id}` : '/badges'">← {{ id ? 'Badge' : 'Badges' }}</RouterLink></p>
  <form class="form" @submit.prevent="save">
    <h1>{{ id ? `Change ${session.words.unit} badge` : `Add a ${session.words.unit} badge` }}</h1>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <label>Name<input v-model="f.name" required maxlength="80" /></label>
    <label>What it is for<textarea v-model="f.purpose" rows="3" maxlength="4000" /></label>
    <fieldset>
      <legend>Requirements</legend>
      <div v-for="(r, i) in f.requirements" :key="r.id ?? `new-${i}`" class="req-edit">
        <span class="code">{{ i + 1 }}</span>
        <textarea v-model="r.text" rows="2" maxlength="1000" :aria-label="`Requirement ${i + 1}`" />
        <span class="req-tools">
          <button type="button" class="link" :disabled="i === 0" :aria-label="`Move requirement ${i + 1} up`" @click="move(i, -1)">↑</button>
          <button type="button" class="link" :disabled="i === f.requirements.length - 1" :aria-label="`Move requirement ${i + 1} down`" @click="move(i, 1)">↓</button>
          <button type="button" class="link" :disabled="f.requirements.length === 1" @click="f.requirements.splice(i, 1)">Remove</button>
        </span>
      </div>
      <button type="button" class="soft" :disabled="f.requirements.length >= 40" @click="f.requirements.push({ text: '' })">Add a requirement</button>
    </fieldset>
    <label>Picture <span class="quiet small">{{ hasImage ? 'It has one. Choose a file to replace it.' : 'PNG, JPEG or WebP, square looks best.' }}</span>
      <input type="file" accept="image/png,image/jpeg,image/webp" @change="pick" />
    </label>
    <label v-if="id" class="check"><input v-model="f.retired" type="checkbox" /> No longer used: hide it from the badge list</label>
    <div class="row">
      <button type="submit" :disabled="busy">{{ busy ? 'Saving…' : 'Save' }}</button>
    </div>
  </form>
</template>
