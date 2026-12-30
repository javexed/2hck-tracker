<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { MessageSummary } from 'shared'
import { useSession } from '../stores/session'
import { api, problemText } from '../api'
import { day } from '../lib/dates'
import { UiButton, UiNotice, UiPageHeading, UiTag } from '../ui'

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
  <UiPageHeading title="Messages">
    <UiButton to="/messages/new">New message</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <UiNotice v-if="session.testMessaging" tone="info">Test mode: nothing is emailed or texted. Each one is written to the <RouterLink to="/test-centre">Test centre</RouterLink> instead.</UiNotice>
  <UiNotice v-else-if="!sending" tone="info">Sending is not switched on yet. Messages are saved so you can see what would go out; nothing is emailed or texted.</UiNotice>
  <p v-if="messages && !messages.length" class="quiet">None yet.</p>
  <ul v-if="messages" class="events">
    <li v-for="m in messages" :key="m.id">
      <RouterLink :to="`/messages/${m.id}`" class="event-title">{{ m.subject }}</RouterLink>
      <UiTag v-if="m.urgent">Urgent</UiTag>
      <UiTag v-if="m.held">Not sent</UiTag>
      <div class="quiet">{{ day(m.sentAt) }} · {{ m.audienceLabel }} · {{ m.emails }} {{ m.emails === 1 ? 'email' : 'emails' }}<template v-if="m.texts">, {{ m.texts }} {{ m.texts === 1 ? 'text' : 'texts' }}</template> · {{ m.sentBy }}</div>
    </li>
  </ul>
</template>
