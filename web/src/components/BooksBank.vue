<script setup lang="ts">
// Bringing in the bank's lines: choose the CSV file the bank offers, check each line, then bring them in.
// The file is read by the tracker and not kept; only each line's date, description and amount go into the books.
import { computed, ref } from 'vue'
import { BOOK_CATEGORIES, type BankLine, type Books } from 'shared'
import { api, problemText } from '../api'
import { dollars } from '../lib/dates'
import { UiButton, UiNotice, UiTag, toast } from '../ui'

const emit = defineEmits<{ update: [books: Books] }>()
const lines = ref<(BankLine & { take: boolean })[] | null>(null)
const skipped = ref(0)
const busy = ref(false)
const problem = ref('')
async function picked(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0]
  if (!file) return
  busy.value = true; problem.value = ''; lines.value = null
  try {
    const p = await api.bankPreview(await file.text())
    lines.value = p.lines.map((l) => ({ ...l, take: l.status !== 'known' }))
    skipped.value = p.skipped
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
const taking = computed(() => lines.value?.filter((l) => l.take && l.status !== 'known') ?? [])
async function bringIn() {
  busy.value = true; problem.value = ''
  try {
    const done = await api.bankImport({ lines: taking.value.map((l) => ({ ref: l.ref, onDay: l.onDay, description: l.description, kind: l.kind, cents: l.cents, category: l.category, matchId: l.status === 'match' ? l.matchId : null })) })
    emit('update', done.books)
    toast(`${done.added} added, ${done.matched} ticked as seen at the bank.`)
    lines.value = null
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <div class="form">
    <label>The bank's file <span class="quiet small">download the account's transactions as CSV from online banking</span><input type="file" accept=".csv,text/csv" :disabled="busy" @change="picked" /></label>
    <p class="quiet small">Only each line's date, description and amount are kept. The file itself, account numbers and balances are not.</p>
  </div>
  <template v-if="lines">
    <p class="quiet" role="status">{{ lines.length }} lines read<template v-if="skipped">, {{ skipped }} skipped (no date or no amount)</template>. {{ lines.filter((l) => l.status === 'known').length }} already brought in.</p>
    <div class="wide"><table class="bank">
      <thead><tr><th></th><th>Date</th><th>Description</th><th class="num">Amount</th><th>Category</th></tr></thead>
      <tbody>
        <tr v-for="l in lines" :key="l.ref" :class="{ known: l.status === 'known' }">
          <td><input v-if="l.status !== 'known'" v-model="l.take" type="checkbox" :aria-label="`Bring in ${l.description}`" /></td>
          <td class="nowrap">{{ l.onDay }}</td>
          <td>{{ l.description }}
            <div v-if="l.status === 'known'" class="quiet small">Already brought in</div>
            <div v-else-if="l.status === 'match'"><UiTag tone="ok">In the books</UiTag> <span class="quiet small">{{ l.matchSays }}: it will be ticked as seen at the bank</span></div>
          </td>
          <td class="num">{{ l.kind === 'out' ? '−' : '' }}{{ dollars(l.cents) }}</td>
          <td><input v-if="l.status === 'new'" v-model="l.category" class="ui-input" list="bank-categories" maxlength="60" :aria-label="`Category for ${l.description}`" /></td>
        </tr>
      </tbody>
    </table></div>
    <datalist id="bank-categories"><option v-for="c in BOOK_CATEGORIES" :key="c" :value="c" /></datalist>
    <div class="row"><UiButton :busy="busy" :disabled="!taking.length" @click="bringIn">Bring in {{ taking.length }} {{ taking.length === 1 ? 'line' : 'lines' }}</UiButton><UiButton variant="link" @click="lines = null">Cancel</UiButton></div>
  </template>
</template>

<style scoped>
.wide { overflow-x: auto; }
.bank { border-collapse: collapse; width: 100%; }
.bank th, .bank td { text-align: left; padding: var(--space-2); border-top: 1px solid var(--line); vertical-align: top; }
.bank .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.bank .known { color: var(--quiet); }
.bank .ui-input { min-width: 9rem; }
.nowrap { white-space: nowrap; }
</style>
