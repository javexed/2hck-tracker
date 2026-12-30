<script setup lang="ts">
// A receipt to print: what was paid for one member between two dates. For the family and leaders who handle money.
import { computed, onMounted, ref } from 'vue'
import { METHOD_LABELS, type MemberDetail, type MemberFees, type TroopDetails } from 'shared'
import { api, problemText } from '../api'
import { day, dollars, today } from '../lib/dates'
import { UiButton, UiNotice, UiPageHeading } from '../ui'

const props = defineProps<{ id: number; from: string; to: string }>()
const fees = ref<MemberFees | null>(null)
const member = ref<MemberDetail | null>(null)
const troop = ref<TroopDetails | null>(null)
const problem = ref('')
onMounted(async () => {
  try {
    ;[fees.value, member.value, troop.value] = await Promise.all([api.memberFees(props.id), api.member(props.id), api.troop().catch(() => null)])
  } catch (e) {
    problem.value = problemText(e)
  }
})
const from = computed(() => props.from || '0000-00-00')
const to = computed(() => props.to || today())
const lines = computed(() => (fees.value?.payments ?? []).filter((p) => p.onDay >= from.value && p.onDay <= to.value).sort((a, b) => a.onDay.localeCompare(b.onDay)))
const print = () => window.print()
</script>

<template>
  <p class="no-print"><RouterLink :to="`/members/${id}`">← {{ member?.firstName ?? 'Member' }}</RouterLink></p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="fees && member">
    <UiPageHeading title="Receipt">
      <UiButton class="no-print" @click="print">Print</UiButton>
    </UiPageHeading>
    <dl class="facts">
      <template v-if="troop?.group"><dt>From</dt><dd>{{ [troop.group, troop.section].filter(Boolean).join(', ') }}</dd></template>
      <dt>For</dt><dd>{{ member.firstName }} {{ member.lastName }}</dd>
      <dt>Dates</dt><dd>{{ props.from ? day(props.from) : 'the start' }} to {{ day(to) }}</dd>
      <dt>Printed</dt><dd>{{ day(today()) }}</dd>
    </dl>
    <p v-if="!lines.length" class="quiet">No payments in these dates.</p>
    <table v-else class="statement">
      <thead><tr><th>Date</th><th>For</th><th>How</th><th class="num">Amount</th></tr></thead>
      <tbody>
        <tr v-for="p in lines" :key="p.id">
          <td class="nowrap">{{ day(p.onDay) }}</td><td>{{ p.eventTitle ?? 'Wallet' }}<template v-if="p.cents < 0"> (refund)</template></td><td>{{ METHOD_LABELS[p.method] }}</td><td class="num">{{ dollars(p.cents) }}</td>
        </tr>
        <tr class="total"><td colspan="3">Total paid</td><td class="num">{{ dollars(lines.reduce((n, p) => n + p.cents, 0)) }}</td></tr>
      </tbody>
    </table>
  </template>
</template>
