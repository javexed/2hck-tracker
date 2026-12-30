<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { ThreadDetail } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'
import { UiButton, UiNotice, UiPageHeading, UiTag, UiTextarea } from '../ui'

const props = defineProps<{ id: number }>()
const session = useSession()
const thread = ref<ThreadDetail | null>(null)
const problem = ref('')
const body = ref('')
const busy = ref(false)

async function run(action: () => Promise<ThreadDetail>) {
  busy.value = true
  problem.value = ''
  try {
    thread.value = await action()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
onMounted(() => run(() => api.thread(props.id)))
const reply = () => run(async () => {
  const t = await api.replyThread(props.id, { body: body.value })
  body.value = ''
  return t
})
const close = () => run(() => api.closeThread(props.id))
const at = (iso: string) => new Date(iso).toLocaleString('en-CA', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto' })
</script>

<template>
  <RouterLink to="/inbox" class="ui-back">← {{ session.answersFamilies ? 'Inbox' : 'Scouter team' }}</RouterLink>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="thread">
    <UiPageHeading :title="thread.subject">
      <UiButton v-if="thread.team && thread.status !== 'closed'" variant="link" :disabled="busy" @click="close">Mark as done</UiButton>
      <template #tags><UiTag v-if="thread.status === 'closed'">Closed</UiTag></template>
    </UiPageHeading>
    <ol class="thread">
      <li v-for="(m, i) in thread.messages" :key="i" :class="{ team: m.fromTeam }">
        <div class="quiet small">{{ m.fromTeam ? `${m.author}, Scouter team` : m.author }} · {{ at(m.at) }}</div>
        <div class="bubble">{{ m.body }}</div>
      </li>
    </ol>
    <form class="form" @submit.prevent="reply">
      <UiTextarea v-model="body" :rows="3" required maxlength="10000" :label="`${thread.team ? 'Answer for the team' : 'Reply'}`" />
      <div class="row"><UiButton type="submit" :disabled="busy">Send</UiButton></div>
    </form>
  </template>
</template>
