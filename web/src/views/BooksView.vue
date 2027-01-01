<script setup lang="ts">
// The books: money in and out, receipts, the budget, the bank's file, and the financial statements.
// Someone who does not keep or read the books sees only the receipts they handed in themselves.
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BOOK_CATEGORIES, type Books, type LedgerEntry, type Records } from 'shared'
import { api, problemText } from '../api'
import BooksBank from '../components/BooksBank.vue'
import BooksBudget from '../components/BooksBudget.vue'
import { day, dollars, today } from '../lib/dates'
import { saveBlob } from '../lib/download'
import { shrink } from '../lib/shrink'
import { useSession } from '../stores/session'
import { UiButton, UiCheck, UiEmpty, UiField, UiInput, UiNotice, UiPageHeading, UiStat, UiTabs, UiTag, ask, toast } from '../ui'

const session = useSession()
const route = useRoute()
const router = useRouter()
const books = ref<Books | null>(null)
const problem = ref('')
const busy = ref(false)
/** Reads or keeps the books; otherwise only hands in receipts. */
const full = computed(() => session.handlesMoney || session.decidesForms)
type Tab = 'ledger' | 'budget' | 'bank' | 'statements'
const tab = ref<Tab>(['ledger', 'budget', 'bank', 'statements'].includes(String(route.query.show)) ? (route.query.show as Tab) : 'ledger')
watch(tab, (t) => { void router.replace({ query: t === 'ledger' ? {} : { show: t } }); if (t === 'statements') void loadPapers() })
const tabs = computed(() => [
  { id: 'ledger' as const, label: 'Money in and out' }, { id: 'budget' as const, label: 'Budget' },
  ...(books.value?.may.keep ? [{ id: 'bank' as const, label: 'Bank file' }] : []), { id: 'statements' as const, label: 'Statements' },
])
async function load(year?: string) { try { books.value = await api.books(year) } catch (e) { problem.value = problemText(e) } }
onMounted(async () => { await load(); if (tab.value === 'statements') void loadPapers() })

// One entry: money in or out, or a receipt for someone's own spending.
const editing = ref<number | 'new' | null>(null)
const blank = () => ({ onDay: today(), kind: 'out' as 'in' | 'out', amount: '', category: '', description: '', eventId: null as number | null, mine: false, settled: true })
const f = reactive(blank())
const photo = ref<File | null>(null)
function edit(e?: LedgerEntry, mine = false) {
  Object.assign(f, e ? { onDay: e.onDay, kind: e.kind, amount: (e.cents / 100).toFixed(2), category: e.category, description: e.description, eventId: e.eventId, mine: !!e.claimedBy, settled: e.settled } : { ...blank(), mine: mine || !books.value?.may.keep })
  photo.value = null; filled.value = []
  editing.value = e?.id ?? 'new'
}
/** Reading the photo: under way, or what it filled in. */
const reading = ref(false)
const filled = ref<string[]>([])
async function picked(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  photo.value = file ? await shrink(file) : null
  filled.value = []
  if (!photo.value || !books.value?.may.read || !photo.value.type.startsWith('image/')) return
  const form = editing.value
  reading.value = true
  const guess = await api.readReceipt(photo.value)
  reading.value = false
  // Only into fields still as they started, and only if the same form is still open.
  if (!guess || editing.value !== form) return
  if (guess.cents && !f.amount) { f.amount = (guess.cents / 100).toFixed(2); filled.value.push('amount') }
  if (guess.onDay && f.onDay === today()) { if (guess.onDay !== f.onDay) filled.value.push('date'); f.onDay = guess.onDay }
  if (guess.vendor && !f.description) { f.description = guess.vendor; filled.value.push('shop') }
}
async function save() {
  const cents = Math.round(parseFloat(f.amount) * 100)
  if (!(cents > 0)) { problem.value = 'Enter the amount, like 42.50.'; return }
  busy.value = true; problem.value = ''
  try {
    const input = { onDay: f.onDay, kind: f.kind, cents, category: f.category, description: f.description, eventId: f.eventId, ...(editing.value === 'new' ? (f.mine ? { settled: false } : {}) : books.value?.may.keep ? { settled: f.settled } : {}) }
    let id: number
    if (editing.value === 'new') { const made = await api.addEntry(input); id = made.id; books.value = made.books } else { id = editing.value as number; books.value = await api.saveEntry(id, input) }
    if (photo.value) books.value = await api.putReceipt(id, photo.value)
    toast(f.mine && editing.value === 'new' ? 'Handed in.' : 'Saved.')
    editing.value = null
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
async function run(action: () => Promise<Books>, said: string) {
  busy.value = true; problem.value = ''
  try { books.value = await action(); toast(said) } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
const remove = async (e: LedgerEntry) => { if (await ask({ title: `Remove “${e.description || e.category || dollars(e.cents)}”?`, body: 'The entry and its receipt are taken out of the books.', yes: 'Remove', danger: true })) void run(() => api.removeEntry(e.id), 'Removed.') }
const paidBack = (e: LedgerEntry) => run(() => api.saveEntry(e.id, { onDay: e.onDay, kind: e.kind, cents: e.cents, category: e.category, description: e.description, eventId: e.eventId, settled: true }), `Marked as paid back to ${e.claimedBy}.`)
async function receipt(e: LedgerEntry) { try { saveBlob(await api.file(`books/entries/${e.id}/receipt`), e.receipt) } catch (err) { problem.value = problemText(err) } }
const mayChange = (e: LedgerEntry) => !!books.value?.may.keep || (e.mine && !e.settled)
const owed = computed(() => books.value?.entries.filter((e) => e.claimedBy && !e.settled) ?? [])

// Financial statements: papers of that kind, filed and read here.
const papers = ref<Records | null>(null)
const statements = computed(() => papers.value?.documents.filter((d) => d.kind === 'financial') ?? [])
async function loadPapers() { try { papers.value = await api.records() } catch (e) { problem.value = problemText(e) } }
const st = reactive({ title: '', onDay: today(), committee: false, file: null as File | null })
const filing = ref(false)
async function fileStatement() {
  if (!st.file) return
  busy.value = true; problem.value = ''
  try { papers.value = await api.fileRecord(st.file, { title: st.title, kind: 'financial', onDay: st.onDay, audience: st.committee ? 'committee' : 'leaders' }); filing.value = false; toast('Filed.') } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
</script>

<template>
  <UiPageHeading :title="`${full ? 'Books' : 'My receipts'}${session.inSection}`">
    <template v-if="books && editing === null && tab === 'ledger'">
      <UiButton v-if="books.may.claim" :variant="books.may.keep ? 'soft' : 'primary'" @click="edit(undefined, true)">Hand in a receipt</UiButton>
      <UiButton v-if="books.may.keep" @click="edit()">Add an entry</UiButton>
    </template>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

  <template v-if="books">
    <form v-if="editing !== null" class="form" @submit.prevent="save">
      <h2>{{ f.mine ? 'A receipt for my own spending' : editing === 'new' ? 'Add an entry' : 'Change the entry' }}</h2>
      <label>Receipt <span class="quiet small">take a photo, or choose a picture or PDF</span><input type="file" accept="image/*,application/pdf" capture="environment" @change="picked" /></label>
      <p v-if="reading" class="quiet" role="status">Reading the receipt…</p>
      <UiNotice v-else-if="filled.length" tone="info">Read from the photo: {{ filled.join(', ') }}. Check before saving.</UiNotice>
      <div class="row">
        <UiField v-if="books.may.keep && !f.mine" v-slot="fl" label="Money"><select :id="fl.id" v-model="f.kind" class="ui-input"><option value="out">Out</option><option value="in">In</option></select></UiField>
        <UiInput v-model="f.amount" label="Amount ($)" inputmode="decimal" placeholder="42.50" />
        <UiInput v-model="f.onDay" label="Date" type="date" />
      </div>
      <UiInput v-model="f.description" label="What it was for" maxlength="300" />
      <div class="row">
        <UiInput v-model="f.category" label="Category" list="book-categories" maxlength="60" :required="false" />
        <datalist id="book-categories"><option v-for="c in BOOK_CATEGORIES" :key="c" :value="c" /></datalist>
        <UiField v-slot="fl" label="For event"><select :id="fl.id" v-model="f.eventId" class="ui-input"><option :value="null">None</option><option v-for="e in books.events" :key="e.id" :value="e.id">{{ e.title }} ({{ day(e.startsAt) }})</option></select></UiField>
      </div>
      <UiCheck v-if="books.may.keep && f.mine && editing !== 'new'" v-model="f.settled">Paid back</UiCheck>
      <div class="row"><UiButton type="submit" :busy="busy">{{ f.mine && editing === 'new' ? 'Hand it in' : 'Save' }}</UiButton><UiButton variant="link" @click="editing = null">Cancel</UiButton></div>
    </form>

    <!-- Someone who only hands in receipts: their own, and whether each has been paid back. -->
    <template v-else-if="!full">
      <UiEmpty v-if="!books.entries.length" title="No receipts handed in">Bought something for the section with your own money? Take a photo of the receipt and hand it in here.</UiEmpty>
      <div v-for="e in books.entries" :key="e.id" class="entry">
        <div><strong>{{ e.description }}</strong> <UiTag :tone="e.settled ? 'ok' : 'warn'">{{ e.settled ? 'Paid back' : 'To be paid back' }}</UiTag><div class="quiet small">{{ day(`${e.onDay}T12:00:00`) }}<template v-if="e.category"> · {{ e.category }}</template></div></div>
        <div class="amount">{{ dollars(e.cents) }}</div>
        <div class="row no-print"><UiButton v-if="e.receipt" variant="link" @click="receipt(e)">Receipt</UiButton><template v-if="mayChange(e)"><UiButton variant="link" @click="edit(e)">Change</UiButton><UiButton variant="link" :disabled="busy" @click="remove(e)">Remove</UiButton></template></div>
      </div>
    </template>

    <UiTabs v-else v-model="tab" label="Books" :tabs="tabs">
      <template #ledger>
        <div class="row no-print">
          <UiField v-slot="fl" label="Scouting year"><select :id="fl.id" class="ui-input" :value="books.year" @change="load(($event.target as HTMLSelectElement).value)"><option v-for="y in books.years" :key="y" :value="y">{{ y }}</option></select></UiField>
        </div>
        <div class="ui-stats">
          <UiStat :value="dollars(books.inCents)" label="in" /><UiStat :value="dollars(books.outCents)" label="out" /><UiStat :value="dollars(books.inCents - books.outCents)" label="difference" />
          <UiStat v-if="books.owedCents" :value="dollars(books.owedCents)" label="to pay back" />
        </div>
        <p v-if="books.walletsCents" class="quiet small">The wallets record {{ dollars(books.walletsCents) }} paid by families this year. That is kept there, and is in these books only where it was entered or came in from the bank.</p>
        <section v-if="owed.length" aria-label="Receipts to pay back">
          <h2>Receipts to pay back</h2>
          <div v-for="e in owed" :key="e.id" class="entry">
            <div><strong>{{ e.claimedBy }}</strong>: {{ e.description }}<div class="quiet small">{{ day(`${e.onDay}T12:00:00`) }}</div></div>
            <div class="amount">{{ dollars(e.cents) }}</div>
            <div class="row no-print"><UiButton v-if="e.receipt" variant="link" @click="receipt(e)">Receipt</UiButton><UiButton v-if="books.may.keep" variant="soft" :disabled="busy" @click="paidBack(e)">Paid back</UiButton></div>
          </div>
        </section>
        <UiEmpty v-if="!books.entries.length" title="Nothing in the books for this year">Add money in and out as it happens, or bring in a file from the bank.</UiEmpty>
        <div v-else class="wide"><table class="ledger stacked">
          <thead><tr><th>Date</th><th>What</th><th class="num">In</th><th class="num">Out</th><th class="no-print"></th></tr></thead>
          <tbody>
            <tr v-for="e in books.entries" :key="e.id">
              <td class="nowrap">{{ e.onDay }}</td>
              <td>{{ e.description || e.category }}<div class="quiet small">{{ [e.category, e.eventTitle, e.claimedBy ? `${e.claimedBy}’s receipt` : '', e.reconciled ? 'seen at the bank' : ''].filter(Boolean).join(' · ') }}</div></td>
              <td class="num" :data-label="e.kind === 'in' ? 'In' : undefined">{{ e.kind === 'in' ? dollars(e.cents) : '' }}</td><td class="num" :data-label="e.kind === 'out' ? 'Out' : undefined">{{ e.kind === 'out' ? dollars(e.cents) : '' }}</td>
              <td class="no-print nowrap"><UiButton v-if="e.receipt" variant="link" @click="receipt(e)">Receipt</UiButton><template v-if="mayChange(e)"><UiButton variant="link" @click="edit(e)">Change</UiButton><UiButton variant="link" :disabled="busy" @click="remove(e)">Remove</UiButton></template></td>
            </tr>
          </tbody>
        </table></div>
      </template>
      <template #budget><BooksBudget :books="books" @update="books = $event" @year="load($event)" /></template>
      <template #bank><BooksBank @update="books = $event" /></template>
      <template #statements>
        <div v-if="papers?.may.file && !filing" class="row"><UiButton @click="filing = true">File a statement</UiButton></div>
        <form v-if="filing" class="form" @submit.prevent="fileStatement">
          <label>File <span class="quiet small">PDF, Word, Excel, PNG or JPEG</span><input type="file" required accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" @change="st.file = ($event.target as HTMLInputElement).files?.[0] ?? null" /></label>
          <div class="row"><UiInput v-model="st.title" label="Title" maxlength="150" /><UiInput v-model="st.onDay" label="Date" type="date" /></div>
          <UiCheck v-model="st.committee">For the Committee only</UiCheck>
          <div class="row"><UiButton type="submit" :busy="busy" :disabled="!st.file">File it</UiButton><UiButton variant="link" @click="filing = false">Cancel</UiButton></div>
        </form>
        <UiEmpty v-if="papers && !statements.length && !filing" title="No statements filed yet">Year-end statements and bank statements are kept here.</UiEmpty>
        <ul class="plain-list">
          <li v-for="d in statements" :key="d.id"><a :href="`/api/records/${d.id}/file`" download>{{ d.title }}</a> <UiTag v-if="d.audience === 'committee'">Committee only</UiTag> <span class="quiet small">{{ day(`${d.onDay}T12:00:00`) }} · filed by {{ d.addedBy }}</span></li>
        </ul>
      </template>
    </UiTabs>
  </template>
</template>

<style scoped>
.entry { display: grid; grid-template-columns: 1fr auto; gap: var(--space-1) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: var(--space-3) var(--space-4); margin: var(--space-2) 0; }
.entry .row { grid-column: 1 / -1; }
.amount { font-variant-numeric: tabular-nums; font-weight: 600; }
.wide { overflow-x: auto; }
.ledger { border-collapse: collapse; width: 100%; }
.ledger th, .ledger td { text-align: left; padding: var(--space-2); border-top: 1px solid var(--line); vertical-align: top; }
.ledger .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.nowrap { white-space: nowrap; }
</style>
