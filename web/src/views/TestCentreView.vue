<script setup lang="ts">
// Test mode: every email and text the tracker would send, and made-up replies.
import { computed, onMounted, ref } from 'vue'
import type { WireItem } from 'shared'
import { api, problemText } from '../api'

const items = ref<WireItem[]>([])
const problem = ref('')
const said = ref('')
const busy = ref(false)
const search = ref('')
const replyingTo = ref<number | null>(null)
const reply = ref('')

async function load() {
  try {
    items.value = await api.testCentre()
  } catch (e) {
    problem.value = problemText(e)
  }
}
onMounted(load)

const shown = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? items.value.filter((i) => `${i.who} ${i.about} ${i.subject} ${i.body}`.toLowerCase().includes(q)) : items.value
})
const emails = computed(() => shown.value.filter((i) => i.channel === 'email'))
const texts = computed(() => shown.value.filter((i) => i.channel === 'sms'))
const time = (at: string) => new Date(at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function start(i: WireItem) {
  replyingTo.value = i.id
  reply.value = ''
  said.value = ''
}
async function send(i: WireItem) {
  busy.value = true
  problem.value = ''
  try {
    said.value = (await api.testReply(i.id, reply.value)).did
    replyingTo.value = null
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
async function clear(all: boolean) {
  if (!confirm(all ? 'Delete every message and conversation made so far, and empty the test centre? Do this before real sending is switched on.' : 'Empty the test centre? Messages and conversations stay.')) return
  await api.clearTestCentre(all)
  await load()
}
</script>

<template>
  <div class="heading">
    <h1>Test centre</h1>
    <span><button v-if="items.length" type="button" class="link" @click="clear(false)">Empty it</button> <button type="button" class="link" @click="clear(true)">Delete all test messages</button></span>
  </div>
  <p class="notice">Test mode: nothing leaves the tracker. This is every email and text it would have sent, and you can answer as the person who got it.</p>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <p v-if="said" class="notice" role="status">{{ said }}</p>
  <input v-if="items.length" v-model="search" type="search" placeholder="Search by name, address or words" aria-label="Search" class="wire-search" />
  <p v-if="!items.length" class="quiet">Nothing yet. Send a message from Messages, or write to the Scouter team as a parent.</p>

  <div v-else class="wire-columns">
    <section v-for="col in [{ name: 'Texts', list: texts, sms: true }, { name: 'Emails', list: emails, sms: false }]" :key="col.name" :aria-label="col.name">
      <h2>{{ col.name }} <span class="count">{{ col.list.length }}</span></h2>
      <p v-if="!col.list.length" class="quiet">None.</p>
      <article v-for="i in col.list" :key="i.id" class="wire" :class="[i.direction, { sms: col.sms }]">
        <div class="wire-head">
          <strong>{{ i.direction === 'out' ? 'To' : 'From' }} {{ i.who }}</strong>
          <span v-if="i.about" class="quiet"> · {{ i.about }}</span>
          <span class="quiet wire-time">{{ time(i.at) }}</span>
        </div>
        <div v-if="i.subject" class="wire-subject">{{ i.subject }}</div>
        <div class="wire-body">{{ i.body }}</div>
        <details v-if="i.attachmentName" class="resources"><summary>📎 {{ i.attachmentName }}</summary><pre class="wire-file">{{ i.attachment }}</pre></details>
        <div class="wire-foot">
          <span v-if="i.direction === 'in'" class="quiet small">Made-up reply</span>
          <RouterLink v-if="i.messageId" :to="`/messages/${i.messageId}`" class="small">Message</RouterLink>
          <RouterLink v-if="i.threadId" :to="`/inbox/${i.threadId}`" class="small">Conversation</RouterLink>
          <button v-if="i.direction === 'out' && replyingTo !== i.id" type="button" class="link small" @click="start(i)">Answer as them</button>
        </div>
        <form v-if="replyingTo === i.id" class="form wire-reply" @submit.prevent="send(i)">
          <textarea v-model="reply" rows="2" required maxlength="5000" :placeholder="col.sms ? 'Their text back (STOP ends texts)' : 'Their reply'" aria-label="Their reply" />
          <div class="row tight"><button type="submit" :disabled="busy">Send as them</button><button type="button" class="link" @click="replyingTo = null">Cancel</button></div>
        </form>
      </article>
    </section>
  </div>
</template>
