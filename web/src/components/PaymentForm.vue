<script setup lang="ts">
// Recording a payment or refund by hand.
import { ref } from 'vue'
import { METHOD_LABELS, type PaymentMethod } from 'shared'
import { api, problemText } from '../api'
import { today, toCents } from '../lib/dates'

const props = defineProps<{ memberId: number; events: { id: number; title: string }[]; eventId?: number | null; amountCents?: number }>()
const emit = defineEmits<{ saved: []; cancel: [] }>()
const kind = ref<'payment' | 'refund'>('payment')
const amount = ref(props.amountCents && props.amountCents > 0 ? String(props.amountCents / 100) : '')
const method = ref<PaymentMethod>('etransfer')
const eventId = ref<number | null>(props.eventId ?? props.events[0]?.id ?? null)
const deposit = ref(false)
const onDay = ref(today())
const notes = ref('')
const problem = ref('')
const busy = ref(false)

async function save() {
  const c = toCents(amount.value)
  if (!(c > 0)) return (problem.value = 'How much?')
  busy.value = true
  problem.value = ''
  try {
    await api.addPayment({ memberId: props.memberId, eventId: eventId.value, cents: kind.value === 'refund' ? -c : c, method: method.value, deposit: deposit.value, onDay: onDay.value, notes: notes.value })
    emit('saved')
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
</script>

<template>
  <form class="payment-form" @submit.prevent="save">
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="row">
      <div class="segmented" role="radiogroup" aria-label="Payment or refund">
        <label :class="{ on: kind === 'payment' }"><input v-model="kind" type="radio" value="payment" />Payment</label>
        <label :class="{ on: kind === 'refund' }"><input v-model="kind" type="radio" value="refund" />Refund</label>
      </div>
    </div>
    <div class="row">
      <label>Amount ($)<input v-model="amount" type="number" min="0.01" step="0.01" class="short" required /></label>
      <label>How
        <select v-model="method"><option v-for="(label, key) in METHOD_LABELS" :key="key" :value="key">{{ label }}</option></select>
      </label>
      <label>Date<input v-model="onDay" type="date" required /></label>
    </div>
    <div v-if="props.eventId === undefined" class="row">
      <label class="grow">For
        <select v-model="eventId">
          <option v-for="e in events" :key="e.id" :value="e.id">{{ e.title }}</option>
          <option :value="null">The wallet, no event</option>
        </select>
      </label>
    </div>
    <div class="row">
      <label class="grow">Note<input v-model="notes" maxlength="500" /></label>
      <label v-if="kind === 'payment'" class="check"><input v-model="deposit" type="checkbox" /> Deposit</label>
    </div>
    <div class="row">
      <button type="submit" :disabled="busy">Save</button>
      <button type="button" class="link" @click="emit('cancel')">Cancel</button>
    </div>
  </form>
</template>
