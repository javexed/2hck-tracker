<script setup lang="ts">
// Conversations with the Scouter team: a family's own, or all of them for the team.
import { onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { ThreadSummary } from 'shared'
import { api, problemText } from '../api'
import { day } from '../lib/dates'
import { useSession } from '../stores/session'
import { UiButton, UiInput, UiNotice, UiPageHeading, UiTag, UiTextarea } from '../ui'

const session = useSession()
const router = useRouter()
const route = useRoute()
const threads = ref<ThreadSummary[] | null>(null)
const problem = ref('')
const writing = ref(route.query.new === '1')
const f = reactive({ subject: '', body: '' })
const busy = ref(false)
const LABEL = { waiting: session.answersFamilies ? 'Needs an answer' : 'Sent', answered: session.answersFamilies ? 'Answered' : 'New answer', closed: 'Closed' } as const

onMounted(async () => {
  try {
    threads.value = await api.threads()
  } catch (e) {
    problem.value = problemText(e)
  }
})
async function send() {
  busy.value = true
  try {
    const t = await api.startThread({ subject: f.subject, body: f.body })
    await router.push(`/inbox/${t.id}`)
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
</script>

<template>
  <UiPageHeading :title="session.answersFamilies ? 'Inbox' : 'Scouter team'">
    <UiButton v-if="!session.answersFamilies && !writing" @click="writing = true">New message</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <form v-if="writing" class="form" @submit.prevent="send">
    <p class="quiet">This goes to the whole Scouter team, not to one leader.<template v-if="session.me?.role === 'youth'"> Your parents can see it too.</template></p>
    <UiInput v-model="f.subject" required maxlength="150" label="About" />
    <UiTextarea v-model="f.body" :rows="5" required maxlength="10000" label="Message" />
    <div class="row">
      <UiButton type="submit" :disabled="busy">Send</UiButton>
      <UiButton variant="link" @click="writing = false">Cancel</UiButton>
    </div>
  </form>
  <p v-if="threads && !threads.length && !writing" class="quiet">{{ session.answersFamilies ? 'No messages from families yet.' : 'No messages yet.' }}</p>
  <ul v-if="threads" class="events">
    <li v-for="t in threads" :key="t.id" :class="{ cancelled: t.status === 'closed' }">
      <RouterLink :to="`/inbox/${t.id}`" class="event-title">{{ t.subject }}</RouterLink>
      <UiTag>{{ LABEL[t.status] }}</UiTag>
      <div class="quiet">{{ t.from }} · {{ day(t.updatedAt) }} · {{ t.count }} {{ t.count === 1 ? 'message' : 'messages' }}</div>
    </li>
  </ul>
</template>
