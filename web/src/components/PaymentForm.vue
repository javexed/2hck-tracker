<script setup lang="ts">
// Recording a payment or refund by hand.
import { ref } from 'vue'
import { METHOD_LABELS, type PaymentMethod } from 'shared'
import { api, problemText } from '../api'
import { today, toCents } from '../lib/dates'
import { UiButton, UiCheck, UiField, UiInput, UiNotice, UiSegmented } from '../ui'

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
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div class="row">
      <UiSegmented v-model="kind" label="Payment or refund" :options="[{ value: 'payment', label: 'Payment' }, { value: 'refund', label: 'Refund' }]" />
    </div>
    <div class="row">
      <UiInput v-model="amount" type="number" min="0.01" step="0.01" required label="Amount ($)" />
      <UiField v-slot="fl" label="How"><select :id="fl.id" class="ui-input" v-model="method"><option v-for="(label, key) in METHOD_LABELS" :key="key" :value="key">{{ label }}</option></select></UiField>
      <UiInput v-model="onDay" type="date" required label="Date" />
    </div>
    <div v-if="props.eventId === undefined" class="row">
      <UiField v-slot="fl" label="For"><select :id="fl.id" class="ui-input" v-model="eventId">
          <option v-for="e in events" :key="e.id" :value="e.id">{{ e.title }}</option>
          <option :value="null">The wallet, no event</option>
        </select></UiField>
    </div>
    <div class="row">
      <UiInput v-model="notes" maxlength="500" label="Note" :required="false" />
      <UiCheck v-if="kind === 'payment'" v-model="deposit">Deposit</UiCheck>
    </div>
    <div class="row">
      <UiButton type="submit" :disabled="busy">Save</UiButton>
      <UiButton variant="link" @click="emit('cancel')">Cancel</UiButton>
    </div>
  </form>
</template>
