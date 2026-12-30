<script setup lang="ts">
// Leaders' notes on a member. Only leaders who may see private details get this at all.
import { onMounted, ref } from 'vue'
import type { MemberNote } from 'shared'
import { api, problemText } from '../api'
import { day } from '../lib/dates'
import { UiButton, UiNotice, UiTextarea, ask } from '../ui'

const props = defineProps<{ memberId: number }>()
const notes = ref<MemberNote[] | null>(null)
const body = ref('')
const problem = ref('')
const busy = ref(false)
onMounted(async () => {
  notes.value = await api.memberNotes(props.memberId).catch(() => null)
})
async function run(action: () => Promise<MemberNote[]>) {
  busy.value = true
  problem.value = ''
  try {
    notes.value = await action()
    body.value = ''
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
const add = () => body.value.trim() && run(() => api.addMemberNote(props.memberId, body.value))
const remove = async (n: MemberNote) => (await ask({ title: 'Remove this note?', yes: 'Remove', danger: true })) && run(() => api.removeMemberNote(props.memberId, n.id))
</script>

<template>
  <section v-if="notes" aria-label="Leaders' notes" class="no-print">
    <h2>Leaders' notes <span v-if="notes.length" class="count">{{ notes.length }}</span></h2>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <ul class="entries">
      <li v-for="n in notes" :key="n.id">
        <div class="multiline">{{ n.body }}</div>
        <span class="quiet small">{{ n.by }} · {{ day(n.at) }}</span>
        <UiButton variant="link" :disabled="busy" @click="remove(n)">Remove</UiButton>
      </li>
    </ul>
    <form class="form" @submit.prevent="add">
      <UiTextarea v-model="body" :rows="2" maxlength="4000" label="Add a note" :required="false" />
      <div class="row"><UiButton type="submit" :disabled="busy || !body.trim()">Save note</UiButton></div>
    </form>
  </section>
</template>
