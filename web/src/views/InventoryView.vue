<script setup lang="ts">
// The badge box: awards waiting to be handed out, what to order, and the count of each badge on hand.
import { computed, onMounted, reactive, ref } from 'vue'
import type { BadgeSummary, Inventory } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'

const inv = ref<Inventory | null>(null)
const catalogue = ref<BadgeSummary[]>([])
const problem = ref('')
const busy = ref(false)
const picked = ref<string[]>([]) // "memberId:badgeId"
const on = ref(today())
const counts = reactive<Record<string, { onHand: number; minimum: number }>>({})
const adding = ref('')

function take(i: Inventory) {
  inv.value = i
  for (const b of i.badges) counts[b.badgeId] = { onHand: b.onHand, minimum: b.minimum }
  picked.value = picked.value.filter((k) => i.waiting.some((w) => `${w.memberId}:${w.badgeId}` === k))
}
async function run(action: () => Promise<Inventory>) {
  busy.value = true
  problem.value = ''
  try {
    take(await action())
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
onMounted(async () => {
  await run(api.inventory)
  catalogue.value = await api.badges().catch(() => [])
})

const toOrder = computed(() => inv.value?.badges.filter((b) => b.toOrder > 0) ?? [])
const byScout = computed(() => {
  const groups = new Map<number, { name: string; list: Inventory['waiting'] }>()
  for (const w of inv.value?.waiting ?? []) groups.set(w.memberId, { name: w.name, list: [...(groups.get(w.memberId)?.list ?? []), w] })
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name))
})
const key = (w: { memberId: number; badgeId: string }) => `${w.memberId}:${w.badgeId}`
const pickAll = () => (picked.value = picked.value.length === inv.value!.waiting.length ? [] : inv.value!.waiting.map(key))
const handOut = () => run(() => api.handOut({ on: on.value, awards: picked.value.map((k) => ({ memberId: Number(k.split(':')[0]), badgeId: k.slice(k.indexOf(':') + 1) })) }))
const takeBack = (r: Inventory['recent'][number]) => confirm(`Not handed out after all: ${r.name}'s ${r.badgeName}? It goes back in the box.`) && run(() => api.takeBack(r.memberId, r.badgeId))
const changed = (id: string) => { const b = inv.value?.badges.find((x) => x.badgeId === id); return !!b && (b.onHand !== counts[id]?.onHand || b.minimum !== counts[id]?.minimum) }
const save = (id: string) => run(() => api.countStock(id, { onHand: Number(counts[id]!.onHand) || 0, minimum: Number(counts[id]!.minimum) || 0 }))
const notListed = computed(() => catalogue.value.filter((b) => !inv.value?.badges.some((x) => x.badgeId === b.id)))
function add() {
  const b = notListed.value.find((x) => x.name === adding.value)
  if (!b) return
  adding.value = ''
  void run(() => api.countStock(b.id, { onHand: 0, minimum: 0 }))
}
const print = () => window.print()
</script>

<template>
  <div class="heading">
    <h1>Badge box</h1>
    <button type="button" class="no-print" @click="print">Print</button>
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <template v-if="inv">
    <section aria-label="To hand out">
      <h2>To hand out <span class="count">{{ inv.waiting.length }}</span></h2>
      <p v-if="!inv.waiting.length" class="quiet">Every awarded badge has been handed out.</p>
      <template v-else>
        <div v-for="g in byScout" :key="g.name" class="task-card awards">
          <strong>{{ g.name }}</strong>
          <label v-for="w in g.list" :key="key(w)" class="check">
            <input v-model="picked" type="checkbox" :value="key(w)" />
            <span class="grow">{{ w.badgeName }}<span class="quiet small under">awarded {{ day(w.awardedOn) }}<template v-if="!w.inStock"> · none in the box</template></span></span>
          </label>
        </div>
        <div class="row no-print hand-out">
          <button type="button" class="link" @click="pickAll">{{ picked.length === inv.waiting.length ? 'Untick all' : 'Tick all' }}</button>
          <label>Handed out on<input v-model="on" type="date" required /></label>
          <button type="button" :disabled="busy || !picked.length" @click="handOut">Mark {{ picked.length || '' }} handed out</button>
        </div>
      </template>
    </section>

    <section v-if="inv.recent.length" aria-label="Handed out lately" class="no-print">
      <h2>Handed out lately <span class="count">{{ inv.recent.length }}</span></h2>
      <ul class="plain-list handed">
        <li v-for="r in inv.recent" :key="key(r)">
          <span class="grow"><strong>{{ r.name }}</strong> {{ r.badgeName }} <span class="quiet small">{{ day(`${r.handedOn}T12:00:00`) }}<template v-if="r.by"> by {{ r.by }}</template></span></span>
          <button type="button" class="link" :disabled="busy" @click="takeBack(r)">Undo</button>
        </li>
      </ul>
    </section>

    <section aria-label="To order">
      <h2>To order <span class="count">{{ toOrder.reduce((n, b) => n + b.toOrder, 0) }}</span></h2>
      <p v-if="!toOrder.length" class="quiet">Nothing: the box covers what is owed.</p>
      <table v-else class="stock">
        <thead><tr><th>Badge</th><th>Order</th><th>Owed</th><th>In the box</th></tr></thead>
        <tbody><tr v-for="b in toOrder" :key="b.badgeId"><td><RouterLink :to="`/badges/${b.badgeId}`">{{ b.name }}</RouterLink></td><td><strong>{{ b.toOrder }}</strong></td><td>{{ b.owed }}</td><td>{{ b.onHand }}</td></tr></tbody>
      </table>
    </section>

    <section aria-label="Stock" class="no-print">
      <h2>In the box</h2>
      <table class="stock counted">
        <thead><tr><th></th><th>Badge</th><th>In the box</th><th>Keep at least</th><th>Owed</th><th>Handed out</th><th></th></tr></thead>
        <tbody>
          <tr v-for="b in inv.badges" :key="b.badgeId">
            <td><img v-if="b.hasImage" :src="`/api/badges/${b.badgeId}/image`" alt="" width="32" height="32" loading="lazy" /></td>
            <td><RouterLink :to="`/badges/${b.badgeId}`">{{ b.name }}</RouterLink></td>
            <td data-label="In the box"><input v-model.number="counts[b.badgeId]!.onHand" type="number" min="0" max="10000" class="short" :aria-label="`${b.name}: in the box`" /></td>
            <td data-label="Keep at least"><input v-model.number="counts[b.badgeId]!.minimum" type="number" min="0" max="10000" class="short" :aria-label="`${b.name}: keep at least`" /></td>
            <td data-label="Owed" :class="{ nil: !b.owed }">{{ b.owed || '' }}</td><td data-label="Handed out" :class="{ nil: !b.handedOut }">{{ b.handedOut || '' }}</td>
            <td><button v-if="changed(b.badgeId)" type="button" :disabled="busy" @click="save(b.badgeId)">Save</button></td>
          </tr>
        </tbody>
      </table>
      <form v-if="notListed.length" class="form row" @submit.prevent="add">
        <label>Add a badge to the box<input v-model="adding" list="all-badges" placeholder="Badge name" /></label>
        <datalist id="all-badges"><option v-for="b in notListed" :key="b.id" :value="b.name" /></datalist>
        <button type="submit">Add</button>
      </form>
    </section>
  </template>
</template>
