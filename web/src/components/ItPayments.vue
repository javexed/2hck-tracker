<script setup lang="ts">
// IT setup: how each section takes money. A Square account for card payments and an e-transfer address, each section its own.
import { computed, onMounted, ref } from 'vue'
import { withCardFee, type PaymentAccount, type SquareCheck } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiCheck, UiInput, UiNotice, UiSelect, UiTag, toast } from '../ui'

const list = ref<PaymentAccount[] | null>(null)
onMounted(async () => { list.value = await api.paymentAccounts().catch(() => null) })
const open = ref<number | null>(null)
const f = ref({ on: false, env: 'production' as 'production' | 'sandbox', token: '', location: '', email: '', note: '', feePercent: '2.8', feeCents: '30' })
/** What a $45.00 fee comes to by card, at the rate typed. */
const example = computed(() => `$45.00 becomes $${(withCardFee(4500, Math.round((Number(f.value.feePercent) || 0) * 100), Math.round(Number(f.value.feeCents) || 0)) / 100).toFixed(2)}`)
const hasToken = ref(false)
const problem = ref('')
const busy = ref(false)
const checked = ref<SquareCheck | null>(null)
function edit(a: PaymentAccount) {
  open.value = a.sectionId; problem.value = ''; checked.value = null; hasToken.value = a.square.hasToken
  f.value = { on: a.square.on, env: a.square.env, token: '', location: a.square.location, email: a.etransfer.email, note: a.etransfer.note, feePercent: String(a.square.feePercent), feeCents: String(a.square.feeCents) }
}
async function check() {
  busy.value = true
  try {
    checked.value = await api.checkSquare(open.value!, f.value.env, f.value.token)
    const only = checked.value.locations.filter((l) => l.status === 'ACTIVE')
    if (!f.value.location && only.length === 1) f.value.location = only[0]!.id
  } catch (e) { checked.value = { ok: false, message: problemText(e), locations: [] } }
  busy.value = false
}
async function save() {
  busy.value = true; problem.value = ''
  try {
    list.value = await api.savePaymentAccount(open.value!, { square: { on: f.value.on, env: f.value.env, token: f.value.token, location: f.value.location, feePercent: Math.min(10, Math.max(0, Number(f.value.feePercent) || 0)), feeCents: Math.min(500, Math.max(0, Math.round(Number(f.value.feeCents) || 0))) }, etransfer: { email: f.value.email, note: f.value.note } })
    open.value = null; toast('Saved.')
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
const ENVS = [{ value: 'production', label: 'Real payments' }, { value: 'sandbox', label: 'Square sandbox (testing)' }]
</script>

<template>
  <section v-if="list" class="panel" aria-label="Payments">
    <div class="panel-head"><h2>Payments</h2></div>
    <div v-for="a in list" :key="a.sectionId" class="account">
      <div class="line">
        <strong>{{ a.section }}</strong>
        <span class="tags">
          <UiTag :tone="a.square.on ? 'ok' : 'neutral'">Card {{ a.square.on ? (a.square.env === 'sandbox' ? 'on (sandbox)' : 'on') : 'off' }}</UiTag>
          <UiTag :tone="a.etransfer.email ? 'ok' : 'neutral'">E-transfer {{ a.etransfer.email ? 'on' : 'off' }}</UiTag>
        </span>
        <UiButton v-if="open !== a.sectionId" variant="link" @click="edit(a)">Set up</UiButton>
      </div>
      <form v-if="open === a.sectionId" class="form" @submit.prevent="save">
        <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
        <h3>Card, through Square</h3>
        <div class="row">
          <UiSelect v-model="f.env" label="Kind of account" :options="ENVS" />
          <UiInput v-model="f.token" label="Access token" type="password" autocomplete="off" optional :placeholder="hasToken ? 'Kept. Enter a new one to replace it.' : ''" />
        </div>
        <div class="row">
          <UiButton variant="soft" :busy="busy" @click="check">Check with Square</UiButton>
          <span v-if="checked" :class="checked.ok ? 'ok' : 'bad'">{{ checked.message }}</span>
        </div>
        <UiSelect v-if="checked?.locations.length" v-model="f.location" label="Location" :options="[{ value: '', label: 'Choose…' }, ...checked.locations.map((l) => ({ value: l.id, label: `${l.name} (${l.currency}${l.status === 'ACTIVE' ? '' : ', not active'})` }))]" />
        <UiInput v-else v-model="f.location" label="Location ID" optional maxlength="60" />
        <div class="row">
          <UiInput v-model="f.feePercent" label="Card fee, %" inputmode="decimal" maxlength="5" />
          <UiInput v-model="f.feeCents" label="plus, cents" inputmode="numeric" maxlength="3" />
        </div>
        <p class="quiet small">Added to what a family pays by card: {{ example }}. Set both to 0 to carry the fee yourselves.</p>
        <UiCheck v-model="f.on">Families may pay by card</UiCheck>
        <h3>E-transfer</h3>
        <UiInput v-model="f.email" label="Send e-transfers to" type="email" optional maxlength="200" />
        <UiInput v-model="f.note" label="A line for families" optional maxlength="300" placeholder="Auto-deposit is on: no password needed." />
        <div class="row"><UiButton type="submit" :busy="busy">Save</UiButton><UiButton variant="link" @click="open = null">Cancel</UiButton></div>
      </form>
    </div>
  </section>
</template>

<style scoped>
.account { border-top: 1px solid var(--line); padding: var(--space-2) 0; }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.line strong { min-width: 6rem; }
.tags { display: flex; gap: var(--space-1); flex-wrap: wrap; flex: 1; }
.ok { color: var(--ok); } .bad { color: var(--problem, #b91c1c); }
h3 { margin: var(--space-3) 0 var(--space-1); font-size: 1rem; }
</style>
