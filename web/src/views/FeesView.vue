<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import type { Balance, Fundraiser, MemberSummary } from 'shared'
import { api, problemText } from '../api'
import { day, dollars, toCents, today } from '../lib/dates'
import { toast } from '../lib/toast'
import { useSession } from '../stores/session'
import { UiButton, UiInput, UiNotice, UiPageHeading, UiTag, ask } from '../ui'

import EtransfersWaiting from '../components/EtransfersWaiting.vue'

const balances = ref<Balance[] | null>(null)
const reload = async () => { balances.value = await api.balances().catch(() => balances.value) }
const problem = ref('')
onMounted(async () => {
  try {
    balances.value = await api.balances()
  } catch (e) {
    problem.value = problemText(e)
  }
})
const owes = (b: Balance) => b.owedCents > b.paidCents
const now = computed(() => (balances.value ?? []).filter((b) => !b.past))
const gone = computed(() => (balances.value ?? []).filter((b) => b.past))
const groups = computed(() => [
  { title: 'Owing', list: now.value.filter(owes) }, { title: 'In credit', list: now.value.filter((b) => !owes(b)) },
  { title: 'Past members owing', list: gone.value.filter(owes) }, { title: 'Past members in credit', list: gone.value.filter((b) => !owes(b)) },
].filter((x) => x.list.length))
const total = (list: Balance[]) => list.reduce((n, b) => n + Math.abs(b.owedCents - b.paidCents), 0)

// Sharing out a fundraiser: its proceeds go into wallets as credits, by shares (an equal one each unless changed).
const session = useSession()
const past = ref<Fundraiser[]>([])
const members = ref<MemberSummary[]>([])
const sharing = ref(false)
const busy = ref(false)
const f = reactive({ name: '', onDay: today(), amount: '' as string | number, shares: {} as Record<number, number> })
onMounted(async () => { past.value = await api.fundraisers().catch(() => []) })
async function open() {
  sharing.value = true
  if (!members.value.length) members.value = (await api.members().catch(() => [])).filter((m) => m.kind === 'youth' && m.status === 'active')
  f.shares = Object.fromEntries(members.value.map((m) => [m.id, 1]))
}
const setAll = (n: number) => { for (const m of members.value) f.shares[m.id] = n }
const totalShares = computed(() => members.value.reduce((n, m) => n + Math.max(0, Number(f.shares[m.id]) || 0), 0))
/** Each one's part, in whole cents; the cents left over from rounding go one each to the first on the list. */
const parts = computed(() => {
  const cents = toCents(f.amount)
  const out = new Map<number, number>()
  if (!(cents > 0) || !totalShares.value) return out
  let left = cents
  const sharers = members.value.filter((m) => (Number(f.shares[m.id]) || 0) > 0)
  for (const m of sharers) { const c = Math.floor((cents * Number(f.shares[m.id])) / totalShares.value); out.set(m.id, c); left -= c }
  for (const m of sharers) { if (left <= 0) break; out.set(m.id, out.get(m.id)! + 1); left-- }
  return out
})
async function share() {
  const shares = [...parts.value].filter(([, cents]) => cents > 0).map(([memberId, cents]) => ({ memberId, cents }))
  if (!shares.length) return (problem.value = 'Enter an amount, and give at least one person a share.')
  if (!(await ask({ title: `Put ${dollars(shares.reduce((n, x) => n + x.cents, 0))} into ${shares.length} ${shares.length === 1 ? 'wallet' : 'wallets'}${session.inSection}?`, body: `From "${f.name}".`, yes: 'Put it in' }))) return
  busy.value = true
  problem.value = ''
  try {
    past.value = await api.shareFundraiser({ name: f.name, onDay: f.onDay, shares })
    balances.value = await api.balances()
    sharing.value = false
    f.name = ''; f.amount = ''
    toast('Shared out into wallets.')
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
async function undo(x: Fundraiser) {
  if (!(await ask({ title: `Undo "${x.name}"?`, body: `Its ${x.shares.length} credits are taken back out of the wallets.`, yes: 'Undo it', danger: true }))) return
  try { past.value = await api.undoFundraiser(x.id); balances.value = await api.balances(); toast('Undone.') } catch (e) { problem.value = problemText(e) }
}
</script>

<template>
  <UiPageHeading title="Wallets">
    <UiButton v-if="!sharing" class="no-print" @click="open">Share out a fundraiser</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <EtransfersWaiting class="no-print" @changed="reload" />
  <p v-if="balances && !balances.length" class="quiet">Everyone is paid up.</p>
  <section v-for="g in groups" :key="g.title" :aria-label="g.title">
    <h2>{{ g.title }} <span class="count">{{ dollars(total(g.list)) }}</span></h2>
    <table>
      <tbody>
        <tr v-for="b in g.list" :key="b.memberId">
          <td><RouterLink :to="`/members/${b.memberId}`">{{ b.firstName }} {{ b.lastName }}</RouterLink><UiTag v-if="b.kind === 'leader'">Leader</UiTag></td>
          <td class="num">{{ dollars(Math.abs(b.owedCents - b.paidCents)) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
  <form v-if="sharing" class="form" @submit.prevent="share">
    <h2>Share out a fundraiser{{ session.inSection }}</h2>
    <div class="row">
      <UiInput v-model="f.name" required maxlength="120" placeholder="Apple Day" label="What it was" />
      <UiInput v-model="f.amount" type="number" min="0.01" step="0.01" required label="Amount to share ($)" />
      <UiInput v-model="f.onDay" type="date" required label="Date" />
    </div>
    <p class="quiet small">Each person's part follows their shares: 1 each is an equal split; give 2 to someone who did twice as much, 0 to leave someone out. <UiButton variant="link" @click="setAll(1)">Everyone 1</UiButton> · <UiButton variant="link" @click="setAll(0)">Everyone 0</UiButton></p>
    <div class="share-list">
      <label v-for="m in members" :key="m.id"><input class="ui-input" v-model.number="f.shares[m.id]" type="number" min="0" step="0.5" :aria-label="`Shares for ${m.firstName} ${m.lastName}`" />{{ m.firstName }} {{ m.lastName }}<span class="amount">{{ parts.get(m.id) ? dollars(parts.get(m.id)!) : '' }}</span></label>
    </div>
    <div class="row">
      <UiButton type="submit" :disabled="busy">Put it into the wallets</UiButton>
      <UiButton variant="link" @click="sharing = false">Cancel</UiButton>
    </div>
  </form>
  <section v-if="past.length" aria-label="Fundraisers shared out">
    <h2>Fundraisers shared out</h2>
    <table>
      <tbody>
        <tr v-for="x in past" :key="x.id">
          <td><details><summary>{{ x.name }}</summary><div v-for="p in x.shares" :key="p.memberId" class="small">{{ p.name }}: {{ dollars(p.cents) }}</div></details></td>
          <td class="quiet">{{ day(x.onDay + 'T12:00:00') }} · {{ x.shares.length }} {{ x.shares.length === 1 ? 'wallet' : 'wallets' }}</td>
          <td class="num">{{ dollars(x.totalCents) }}</td>
          <td class="no-print"><UiButton variant="link" @click="undo(x)">Undo</UiButton></td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
