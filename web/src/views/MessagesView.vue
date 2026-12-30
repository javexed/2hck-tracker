<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { MessageSummary } from 'shared'
import { useSession } from '../stores/session'
import { api, problemText } from '../api'
import { day } from '../lib/dates'

const messages = ref<MessageSummary[] | null>(null)
const session = useSession()
const sending = ref(true)
const problem = ref('')
onMounted(async () => {
  try {
    ;[messages.value, { sending: sending.value }] = await Promise.all([api.messages(), api.messaging()])
  } catch (e) {
    problem.value = problemText(e)
  }
})
</script>

<template>
  <div class="heading">
    <h1>Messages</h1>
    <RouterLink to="/messages/new" class="button">New message</RouterLink>
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <p v-if="session.testMessaging" class="notice">Test mode: nothing is emailed or texted. Each one is written to the <RouterLink to="/test-centre">Test centre</RouterLink> instead.</p>
  <p v-else-if="!sending" class="notice">Sending is not switched on yet. Messages are saved so you can see what would go out; nothing is emailed or texted.</p>
  <p v-if="messages && !messages.length" class="quiet">None yet.</p>
  <ul v-if="messages" class="events">
    <li v-for="m in messages" :key="m.id">
      <RouterLink :to="`/messages/${m.id}`" class="event-title">{{ m.subject }}</RouterLink>
      <span v-if="m.urgent" class="tag">Urgent</span>
      <span v-if="m.held" class="tag">Not sent</span>
      <div class="quiet">{{ day(m.sentAt) }} · {{ m.audienceLabel }} · {{ m.emails }} {{ m.emails === 1 ? 'email' : 'emails' }}<template v-if="m.texts">, {{ m.texts }} {{ m.texts === 1 ? 'text' : 'texts' }}</template> · {{ m.sentBy }}</div>
    </li>
  </ul>
</template>
