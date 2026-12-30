<script setup lang="ts">
// A member's wallet: the balance, and a statement of money in and what each event cost. Shown to the
// member's family and to leaders with "money"; hidden when there is nothing.
import { computed, onMounted, ref } from 'vue'
import type { MemberFees } from 'shared'
import { api, problemText } from '../api'
import { day, dollars } from '../lib/dates'
import PaymentForm from './PaymentForm.vue'
import PayBox from './PayBox.vue'
import { UiButton, UiNotice, ask } from '../ui'

const props = defineProps<{ memberId: number }>()
const fees = ref<MemberFees | null>(null)
const problem = ref('')
const adding = ref(false)
const load = async () => {
  try {
    fees.value = await api.memberFees(props.memberId)
  } catch {
    fees.value = null // not this person's to see
  }
}
onMounted(load)
// Newest first; the last few unless asked for all.
const SHORT = 8
const all = ref(false)
const recent = computed(() => { const lines = [...(fees.value?.statement ?? [])].reverse(); return all.value ? lines : lines.slice(0, SHORT) })
const shown = computed(() => !!fees.value && (fees.value.events.length > 0 || fees.value.payments.length > 0 || fees.value.may.record))

async function remove(id: number) {
  if (!(await ask({ title: 'Remove this payment?', yes: 'Remove', danger: true }))) return
  try {
    await api.removePayment(id)
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
}
</script>

<template>
  <section v-if="fees && shown" aria-label="Wallet" class="fees">
    <div class="heading">
      <h2>Wallet <span class="count" :class="{ owing: fees.balanceCents > 0 }">{{ fees.balanceCents > 0 ? `${dollars(fees.balanceCents)} owing` : fees.balanceCents < 0 ? `${dollars(-fees.balanceCents)} in credit` : 'paid up' }}</span></h2>
      <UiButton v-if="fees.may.record && !adding" @click="adding = true">Add money</UiButton>
    </div>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <PayBox v-if="fees.balanceCents > 0" :member-id="memberId" @paid="load" />
    <PaymentForm v-if="adding" :member-id="memberId" :events="fees.events.map((e) => ({ id: e.eventId, title: e.title }))"
      @saved="adding = false; load()" @cancel="adding = false" />
    <table v-if="recent.length" class="statement">
      <thead><tr><th>Date</th><th></th><th class="num">In</th><th class="num">Out</th><th class="num">Balance</th><th v-if="fees.may.record"></th></tr></thead>
      <tbody>
        <tr v-for="(l, i) in recent" :key="i">
          <td class="nowrap">{{ day(l.day) }}</td>
          <td><RouterLink v-if="l.eventId && !l.paymentId" :to="`/events/${l.eventId}`">{{ l.label }}</RouterLink><template v-else>{{ l.label }}</template></td>
          <td class="num">{{ l.cents > 0 ? dollars(l.cents) : '' }}</td>
          <td class="num">{{ l.cents < 0 ? dollars(-l.cents) : '' }}</td>
          <td class="num" :class="{ owing: l.walletCents < 0 }">{{ dollars(l.walletCents) }}</td>
          <td v-if="fees.may.record"><UiButton v-if="l.paymentId" variant="link" @click="remove(l.paymentId)">Remove</UiButton></td>
        </tr>
      </tbody>
    </table>
    <UiButton v-if="fees.statement.length > SHORT && !all" variant="link" @click="all = true">All {{ fees.statement.length }} lines</UiButton>
    <RouterLink v-if="fees.payments.length" :to="`/members/${memberId}/receipt`" class="no-print">Receipt</RouterLink>
    <details v-if="fees.events.length" class="resources">
      <summary>By event</summary>
      <table>
        <thead><tr><th>Event</th><th class="num">Cost</th><th class="num">Paid</th><th class="num">Owing</th></tr></thead>
        <tbody>
          <tr v-for="e in fees.events" :key="e.eventId">
            <td><RouterLink :to="`/events/${e.eventId}`">{{ e.title }}</RouterLink> <span class="quiet small">{{ day(e.startsAt) }}</span></td>
            <td class="num">{{ dollars(e.owedCents) }}</td>
            <td class="num">{{ dollars(e.paidCents) }}</td>
            <td class="num">{{ e.owedCents - e.paidCents ? dollars(e.owedCents - e.paidCents) : '' }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </section>
</template>
