<script setup lang="ts">
// Leaders' notes on a member. Only leaders who may see private details get this at all.
import { onMounted, ref } from 'vue'
import type { MemberNote } from 'shared'
import { api, problemText } from '../api'
import { day } from '../lib/dates'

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
const remove = (n: MemberNote) => confirm('Remove this note?') && run(() => api.removeMemberNote(props.memberId, n.id))
</script>

<template>
  <section v-if="notes" aria-label="Leaders' notes" class="no-print">
    <h2>Leaders' notes <span v-if="notes.length" class="count">{{ notes.length }}</span></h2>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <ul class="entries">
      <li v-for="n in notes" :key="n.id">
        <div class="multiline">{{ n.body }}</div>
        <span class="quiet small">{{ n.by }} · {{ day(n.at) }}</span>
        <button type="button" class="link" :disabled="busy" @click="remove(n)">Remove</button>
      </li>
    </ul>
    <form class="form" @submit.prevent="add">
      <label>Add a note<textarea v-model="body" rows="2" maxlength="4000" /></label>
      <div class="row"><button type="submit" :disabled="busy || !body.trim()">Save note</button></div>
    </form>
  </section>
</template>
