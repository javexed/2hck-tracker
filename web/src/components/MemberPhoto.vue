<script setup lang="ts">
// A member's photo, with a way to add or change it for those who may. The picture is made small here before it is sent.
import { ref } from 'vue'
import { api, problemText } from '../api'
import { UiButton, UiNotice, ask } from '../ui'

const props = defineProps<{ memberId: number; has: boolean; mayChange: boolean }>()
const has = ref(props.has)
const stamp = ref(0)
const problem = ref('')
const picker = ref<HTMLInputElement | null>(null)

/** At most 480 px on the long side, as JPEG. */
async function small(file: File): Promise<Blob> {
  const image = await createImageBitmap(file)
  const scale = Math.min(1, 480 / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not read the picture'))), 'image/jpeg', 0.85))
}
async function choose(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  if (!file) return
  problem.value = ''
  try {
    await api.setPhoto(props.memberId, await small(file))
    has.value = true
    stamp.value = Date.now()
  } catch (e) {
    problem.value = e instanceof Error && !('status' in e) ? 'That file is not a picture.' : problemText(e)
  }
  if (picker.value) picker.value.value = ''
}
async function remove() {
  if (!(await ask({ title: 'Remove the photo?', yes: 'Remove', danger: true }))) return
  await api.removePhoto(props.memberId).catch((e) => (problem.value = problemText(e)))
  has.value = false
}
</script>

<template>
  <div v-if="has || mayChange" class="member-photo">
    <img v-if="has" :src="`/api/members/${memberId}/photo?v=${stamp}`" alt="" width="72" height="72" />
    <div v-if="mayChange" class="no-print">
      <UiButton variant="link" @click="picker?.click()">{{ has ? 'Change photo' : 'Add a photo' }}</UiButton>
      <UiButton v-if="has" variant="link" @click="remove">Remove</UiButton>
      <input ref="picker" type="file" accept="image/*" hidden @change="choose" />
    </div>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  </div>
</template>
