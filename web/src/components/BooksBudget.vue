<script setup lang="ts">
// The budget for a Scouting year, by category, beside what has happened so far.
import { computed, reactive, ref, watch } from 'vue'
import { BOOK_CATEGORIES, type Books } from 'shared'
import { api, problemText } from '../api'
import { dollars } from '../lib/dates'
import { UiButton, UiField, UiNotice, toast } from '../ui'

const props = defineProps<{ books: Books }>()
const emit = defineEmits<{ update: [books: Books]; year: [year: string] }>()
const editing = ref(false)
const busy = ref(false)
const problem = ref('')
const lines = reactive<{ kind: 'in' | 'out'; category: string; amount: string }[]>([])
function start() {
  lines.splice(0, lines.length, ...props.books.categories.filter((c) => c.budgetCents).map((c) => ({ kind: c.kind, category: c.category, amount: String(c.budgetCents / 100) })))
  if (!lines.length) lines.push({ kind: 'in', category: 'Registration', amount: '' }, { kind: 'in', category: 'Fundraising', amount: '' }, { kind: 'out', category: 'Camps', amount: '' }, { kind: 'out', category: 'Program supplies', amount: '' }, { kind: 'out', category: 'Badges', amount: '' })
  editing.value = true
}
watch(() => props.books.year, () => { editing.value = false })
async function save() {
  busy.value = true; problem.value = ''
  try {
    emit('update', await api.saveBudget({ year: props.books.year, lines: lines.filter((l) => l.category.trim() && parseFloat(l.amount) > 0).map((l) => ({ kind: l.kind, category: l.category.trim(), cents: Math.round(parseFloat(l.amount) * 100) })) }))
    editing.value = false; toast('Budget saved.')
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
const part = (kind: 'in' | 'out') => props.books.categories.filter((c) => c.kind === kind)
const total = (kind: 'in' | 'out', what: 'budgetCents' | 'actualCents') => part(kind).reduce((n, c) => n + c[what], 0)
const share = (c: { budgetCents: number; actualCents: number }) => (c.budgetCents ? Math.min(100, Math.round((c.actualCents / c.budgetCents) * 100)) : 0)
const any = computed(() => props.books.categories.length > 0)
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <div class="row no-print">
    <UiField v-slot="fl" label="Scouting year"><select :id="fl.id" class="ui-input" :value="books.year" @change="emit('year', ($event.target as HTMLSelectElement).value)"><option v-for="y in books.years" :key="y" :value="y">{{ y }}</option></select></UiField>
    <UiButton v-if="books.may.keep && !editing" variant="soft" @click="start">{{ books.categories.some((c) => c.budgetCents) ? 'Change the budget' : 'Set a budget' }}</UiButton>
  </div>
  <form v-if="editing" class="form" @submit.prevent="save">
    <div v-for="(l, i) in lines" :key="i" class="row tight">
      <select v-model="l.kind" class="ui-input kind" aria-label="In or out"><option value="in">In</option><option value="out">Out</option></select>
      <input v-model="l.category" class="ui-input" list="budget-categories" aria-label="Category" maxlength="60" placeholder="Category" />
      <input v-model="l.amount" class="ui-input amount" inputmode="decimal" aria-label="Amount in dollars" placeholder="0" />
      <UiButton variant="link" :aria-label="`Remove ${l.category || 'line'}`" @click="lines.splice(i, 1)">Remove</UiButton>
    </div>
    <datalist id="budget-categories"><option v-for="c in BOOK_CATEGORIES" :key="c" :value="c" /></datalist>
    <div class="row"><UiButton variant="soft" @click="lines.push({ kind: 'out', category: '', amount: '' })">Add a line</UiButton></div>
    <div class="row"><UiButton type="submit" :busy="busy">Save the budget</UiButton><UiButton variant="link" @click="editing = false">Cancel</UiButton></div>
  </form>
  <template v-else>
    <p v-if="!any" class="quiet">No budget and nothing in the books for {{ books.year }} yet.</p>
    <section v-for="kind in (['in', 'out'] as const)" :key="kind" :aria-label="kind === 'in' ? 'Money in' : 'Money out'">
      <template v-if="part(kind).length">
        <h2>{{ kind === 'in' ? 'Money in' : 'Money out' }}</h2>
        <div class="wide"><table class="budget">
          <thead><tr><th>Category</th><th class="num">Budget</th><th class="num">So far</th><th class="num">Left</th><th class="bar-col"></th></tr></thead>
          <tbody>
            <tr v-for="c in part(kind)" :key="c.category">
              <td>{{ c.category }}</td><td class="num">{{ c.budgetCents ? dollars(c.budgetCents) : '' }}</td><td class="num">{{ dollars(c.actualCents) }}</td>
              <td class="num" :class="{ over: c.budgetCents && kind === 'out' && c.actualCents > c.budgetCents }">{{ c.budgetCents ? dollars(c.budgetCents - c.actualCents) : '' }}</td>
              <td class="bar-col"><div v-if="c.budgetCents" class="bar" role="img" :aria-label="`${share(c)}% of budget`"><span :style="{ width: `${share(c)}%` }" :class="{ over: kind === 'out' && c.actualCents > c.budgetCents }"></span></div></td>
            </tr>
          </tbody>
          <tfoot><tr><th>Total</th><td class="num">{{ dollars(total(kind, 'budgetCents')) }}</td><td class="num">{{ dollars(total(kind, 'actualCents')) }}</td><td></td><td></td></tr></tfoot>
        </table></div>
      </template>
    </section>
  </template>
</template>

<style scoped>
.wide { overflow-x: auto; }
.budget { border-collapse: collapse; width: 100%; }
.budget th, .budget td { text-align: left; padding: var(--space-2); border-top: 1px solid var(--line); }
.budget .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.budget td.over { color: var(--problem, #b42318); font-weight: 600; }
.bar-col { width: 22%; min-width: 4rem; }
.bar { height: 0.6rem; border-radius: 0.3rem; background: var(--line); overflow: hidden; }
.bar span { display: block; height: 100%; background: var(--accent); }
.bar span.over { background: var(--problem, #b42318); }
.kind { width: 5rem; flex: none; }
.amount { width: 7rem; flex: none; }
@media (max-width: 520px) { .bar-col { display: none; } }
</style>
