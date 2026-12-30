<script setup lang="ts">
// How a balance owing can be paid: by card (Square's own page, opened in a new tab) or by e-transfer to the
// section's address. Shown only while something is owing and the section takes payment one of these ways.
import { onMounted, ref } from 'vue'
import type { PayWays } from 'shared'
import { api, problemText } from '../api'
import { day as shortDate, dollars } from '../lib/dates'
import { UiButton, UiCheck, UiNotice, toast } from '../ui'

const props = defineProps<{ memberId: number }>()
const emit = defineEmits<{ paid: [] }>()
const w = ref<PayWays | null>(null)
const problem = ref('')
const busy = ref(false)
/** The payer covers the card fee unless they untick it. */
const cover = ref(true)
const load = async () => { w.value = await api.payWays(props.memberId).catch(() => null) }
onMounted(load)
async function card() {
  busy.value = true; problem.value = ''
  try {
    const { url } = await api.payByCard(props.memberId, cover.value)
    window.open(url, '_blank', 'noopener')
    await load()
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
/** After paying on Square's page: look again; the tracker hears within a minute or two. */
async function check() {
  const before = w.value?.owingCents
  await load()
  if (w.value && before !== undefined && w.value.owingCents < before) { toast('Payment received. Thank you!'); emit('paid') } else toast('Not seen yet. It can take a minute or two.')
}
const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast('Copied.') } catch { /* the address is on the page to type */ } }
const details = () => (w.value?.etransfer ? `Send ${dollars(w.value.owingCents)} by e-transfer to ${w.value.etransfer.email}\nMessage: ${w.value.etransfer.reference}` : '')
async function sent() {
  busy.value = true; problem.value = ''
  try { w.value = await api.etransferSent(props.memberId); toast('Thank you. It shows as paid once it arrives.') } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
/** For those who handle money: it arrived (recorded in the wallet) or it did not. */
async function settle(received: boolean) {
  const id = w.value?.etransfer?.sent?.id
  if (!id) return
  busy.value = true; problem.value = ''
  try { await api.settleEtransfer(id, received); toast(received ? 'Recorded.' : 'Marked as not received.'); await load(); if (received) emit('paid') } catch (e) { problem.value = problemText(e); await load() }
  busy.value = false
}
</script>

<template>
  <div v-if="w && w.owingCents > 0 && (w.card || w.etransfer)" class="pay no-print">
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div v-if="w.etransfer" class="way etransfer">
      <div><strong>Pay {{ dollars(w.owingCents) }} by e-transfer</strong><template v-if="w.card && w.cardCents > w.owingCents"> (no fee)</template> to <button type="button" class="copy" :title="`Copy ${w.etransfer.email}`" @click="copy(w.etransfer.email)">{{ w.etransfer.email }}</button></div>
      <div class="quiet small">In your bank's message box, type <button type="button" class="copy" title="Copy this" @click="copy(w.etransfer.reference)">{{ w.etransfer.reference }}</button> so the treasurer knows who it is for.<template v-if="w.etransfer.note">{{ ` ${w.etransfer.note}` }}</template></div>
      <div v-if="w.etransfer.sent" class="sent">
        <span>E-transfer of {{ dollars(w.etransfer.sent.cents) }} said sent on {{ shortDate(w.etransfer.sent.on) }}. Waiting to be confirmed.</span>
        <template v-if="w.mayConfirm"><UiButton :busy="busy" @click="settle(true)">It arrived</UiButton><UiButton variant="link" :disabled="busy" @click="settle(false)">Not received</UiButton></template>
      </div>
      <div v-else class="way buttons">
        <UiButton variant="soft" @click="copy(details())">Copy details</UiButton>
        <UiButton variant="soft" :busy="busy" @click="sent">I've sent it</UiButton>
      </div>
    </div>
    <div v-if="w.card" class="way">
      <UiButton :variant="w.etransfer ? 'soft' : undefined" :busy="busy" @click="card">{{ w.etransfer ? 'Or pay' : 'Pay' }} {{ dollars(cover ? w.cardCents : w.owingCents) }} by card</UiButton>
      <UiCheck v-if="w.cardCents > w.owingCents" v-model="cover" class="fee">Add {{ dollars(w.cardCents - w.owingCents) }} to cover the card fee, so the group receives the full {{ dollars(w.owingCents) }}</UiCheck>
      <template v-if="w.waiting"><a :href="w.waiting.url" target="_blank" rel="noopener">Open the payment page again</a><UiButton variant="link" @click="check">I have paid</UiButton></template>
    </div>
  </div>
</template>

<style scoped>
.pay { border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: var(--space-3); margin: var(--space-2) 0 var(--space-3); display: grid; gap: var(--space-3); }
.way { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.etransfer { display: block; }
.fee { flex: 1 1 12rem; }
.buttons, .sent { margin-top: var(--space-2); }
.sent { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.copy { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: var(--accent); cursor: pointer; text-decoration: underline; overflow-wrap: anywhere; }
</style>
