<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { DELIVERY_LABELS, type MessageDetail } from 'shared'
import { api, problemText } from '../api'
import { day } from '../lib/dates'
import { UiNotice, UiPageHeading, UiTag } from '../ui'

const props = defineProps<{ id: number }>()
const m = ref<MessageDetail | null>(null)
const problem = ref('')
// While anything is still waiting to go, look again every two seconds (for a minute at most).
let looks = 0
async function load() {
  try {
    m.value = await api.message(props.id)
    if (m.value.deliveries.some((d) => d.status === 'queued') && looks++ < 30) timer = setTimeout(load, 2000)
  } catch (e) {
    problem.value = problemText(e)
  }
}
let timer: ReturnType<typeof setTimeout> | undefined
onMounted(load)
onUnmounted(() => clearTimeout(timer))
/** What became of it, in one line: how many went, wait, were not sent, failed. */
const outcome = computed(() => {
  const d = m.value?.deliveries ?? []
  const n = (status: string, channel?: string) => d.filter((x) => x.status === status && (!channel || x.channel === channel)).length
  const of = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
  const sent = [n('sent', 'email') ? of(n('sent', 'email'), 'email') : '', n('sent', 'sms') ? of(n('sent', 'sms'), 'text') : ''].filter(Boolean).join(' and ')
  return { sent, waiting: n('queued'), held: n('held'), failed: n('failed') + n('bounced') }
})
const emails = computed(() => m.value?.deliveries.filter((d) => d.channel === 'email') ?? [])
const texts = computed(() => m.value?.deliveries.filter((d) => d.channel === 'sms') ?? [])
</script>

<template>
  <RouterLink to="/messages" class="ui-back">← Messages</RouterLink>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="m">
    <UiPageHeading :title="m.subject"><template #tags><UiTag v-if="m.urgent">Urgent</UiTag></template></UiPageHeading>
    <p class="quiet">{{ day(m.sentAt) }} · {{ m.audienceLabel }} · {{ m.sentBy }}</p>
    <UiNotice v-if="m.deliveries.some((d) => d.status === 'test')" tone="info">Test mode: nothing left the tracker. <RouterLink to="/test-centre">See each email and text in the Test centre</RouterLink>.</UiNotice>
    <UiNotice v-else-if="m.held" tone="info">Not sent: sending was not switched on, or nobody in the group is on the pilot list. This is what would have gone out.</UiNotice>
    <div v-else class="outcome" role="status">
      <strong v-if="outcome.sent" class="went">✓ Sent: {{ outcome.sent }}</strong>
      <span v-if="outcome.waiting">Sending {{ outcome.waiting }} more…</span>
      <span v-if="outcome.held">{{ outcome.held }} not sent (not on the pilot list)</span>
      <span v-if="outcome.failed" class="failed">{{ outcome.failed }} failed: see below</span>
    </div>
    <section aria-label="Email">
      <h2>Email <span class="count">{{ emails.length }}</span></h2>
      <div class="message-body">{{ m.body }}</div>
      <table>
        <thead><tr><th>To</th><th>About</th><th>Status</th></tr></thead>
        <tbody>
          <tr v-for="(d, i) in emails" :key="i"><td>{{ d.to }}</td><td>{{ d.about }}</td><td>{{ DELIVERY_LABELS[d.status] }}<template v-if="d.detail"> · {{ d.detail }}</template></td></tr>
        </tbody>
      </table>
    </section>
    <section aria-label="Text">
      <h2>Text <span class="count">{{ texts.length }}</span></h2>
      <p v-if="!m.smsText && !texts.length" class="quiet">No text version was written.</p>
      <template v-else>
        <div v-if="m.smsText" class="message-body">{{ m.smsText }}</div>
        <p v-if="!texts.length" class="quiet">Nobody in this group has chosen texts{{ m.urgent ? '' : ' for messages that are not urgent' }}.</p>
        <table v-else>
          <thead><tr><th>To</th><th>About</th><th>Status</th></tr></thead>
          <tbody>
            <tr v-for="(d, i) in texts" :key="i"><td>{{ d.to }}</td><td>{{ d.about }}</td><td>{{ DELIVERY_LABELS[d.status] }}<template v-if="d.detail"> · {{ d.detail }}</template></td></tr>
          </tbody>
        </table>
      </template>
    </section>
  </template>
</template>
