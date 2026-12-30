<script setup lang="ts">
// For those who handle money: e-transfers families say they have sent, to confirm with one tap.
import { onMounted, ref } from 'vue'
import type { EtransferWaiting } from 'shared'
import { api, problemText } from '../api'
import { day, dollars } from '../lib/dates'
import { UiButton, UiNotice, toast } from '../ui'

const emit = defineEmits<{ changed: [] }>()
const list = ref<EtransferWaiting[]>([])
const problem = ref('')
const busy = ref(0)
const load = async () => { list.value = await api.etransfersWaiting().catch(() => []) }
onMounted(load)
async function settle(e: EtransferWaiting, received: boolean) {
  busy.value = e.id; problem.value = ''
  try { await api.settleEtransfer(e.id, received); toast(received ? `Recorded for ${e.name}.` : 'Marked as not received.'); if (received) emit('changed') } catch (x) { problem.value = problemText(x) }
  await load(); busy.value = 0
}
</script>

<template>
  <section v-if="list.length" class="waiting" aria-label="E-transfers to confirm">
    <h2>E-transfers to confirm <span class="count">{{ list.length }}</span></h2>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <ul>
      <li v-for="e in list" :key="e.id">
        <span class="who"><RouterLink :to="`/members/${e.memberId}`">{{ e.name }}</RouterLink> <strong>{{ dollars(e.cents) }}</strong> <span class="quiet small">sent {{ day(e.on) }} · {{ e.reference }}</span></span>
        <span class="acts"><UiButton :busy="busy === e.id" :aria-label="`It arrived: ${e.name}`" @click="settle(e, true)">It arrived</UiButton><UiButton variant="link" :disabled="busy === e.id" :aria-label="`Not received: ${e.name}`" @click="settle(e, false)">Not received</UiButton></span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.waiting { border: 1px solid var(--line); border-left: 4px solid var(--accent); border-radius: var(--radius); background: var(--card); padding: var(--space-2) var(--space-3); margin: var(--space-3) 0; }
h2 { margin: 0 0 var(--space-1); }
ul { list-style: none; margin: 0; padding: 0; }
li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); padding: var(--space-2) 0; border-top: 1px solid var(--line); }
.acts { display: flex; align-items: center; gap: var(--space-3); }
</style>
