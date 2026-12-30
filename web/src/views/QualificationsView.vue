<script setup lang="ts">
// What leaders and helpers hold: the screening every Scouter needs, what is running out, and each person's list.
import { computed, onMounted, reactive, ref } from 'vue'
import type { Qualifications, QualificationType } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'
import ReadinessView from './ReadinessView.vue'
import { UiButton, UiCheck, UiField, UiInput, UiNotice, UiPageHeading, UiTabs, UiTag, ask } from '../ui'

const q = ref<Qualifications | null>(null)
const problem = ref('')
const busy = ref(false)
// Who is ready comes first; recording a date anywhere on the page brings it up to date.
const tab = ref<'ready' | 'screening' | 'held'>('ready')
const stamp = ref(0)
async function run(action: () => Promise<Qualifications>) {
  busy.value = true
  problem.value = ''
  try {
    q.value = await action()
    stamp.value++
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
onMounted(() => run(api.qualifications))

const now = today()
const soonDay = (() => { const d = new Date(`${now}T12:00:00`); d.setDate(d.getDate() + 90); return d.toISOString().slice(0, 10) })()
type State = 'ok' | 'soon' | 'expired'
const stateOf = (expiresOn: string | null): State => (!expiresOn ? 'ok' : expiresOn < now ? 'expired' : expiresOn <= soonDay ? 'soon' : 'ok')
const typeOf = (id: number) => q.value?.types.find((t) => t.id === id)
const required = computed(() => q.value?.types.filter((t) => t.required && !t.retired) ?? [])
const scouters = computed(() => q.value?.people.filter((p) => p.kind === 'leader' && p.active) ?? [])
const heldBy = (p: Qualifications['people'][number], typeId: number) => p.held.find((h) => h.qualificationId === typeId)
const gaps = computed(() => scouters.value.reduce((n, p) => n + required.value.filter((t) => { const h = heldBy(p, t.id); return !h || stateOf(h.expiresOn) === 'expired' }).length, 0))
const running = computed(() => (q.value?.people ?? []).filter((p) => p.active).flatMap((p) => p.held.map((h) => ({ p, h, t: typeOf(h.qualificationId), state: stateOf(h.expiresOn) })))
  .filter((x) => x.state !== 'ok' && x.t && !x.t.retired).sort((a, b) => (a.h.expiresOn ?? '').localeCompare(b.h.expiresOn ?? '')))
const sorted = (p: Qualifications['people'][number]) => p.held.map((h) => ({ h, t: typeOf(h.qualificationId)! })).filter((x) => x.t).sort((a, b) => a.t.category.localeCompare(b.t.category) || a.t.name.localeCompare(b.t.name))

// Recording one for a person.
const adding = reactive({ memberId: 0, typeId: 0, expiresOn: '', notes: '' })
function open(memberId: number, typeId = 0, expiresOn: string | null = null, notes = '') {
  Object.assign(adding, { memberId, typeId, expiresOn: expiresOn ?? '', notes })
}
const addingType = computed(() => typeOf(adding.typeId))
function pickType() {
  const t = addingType.value
  if (!t?.termYears) return (adding.expiresOn = '')
  // Earned today: it runs out the term from now. Change the date if it was earned earlier.
  const d = new Date(`${now}T12:00:00`)
  d.setFullYear(d.getFullYear() + t.termYears)
  adding.expiresOn = d.toISOString().slice(0, 10)
}
async function save() {
  if (!adding.typeId) return
  await run(() => api.saveHeld(adding.memberId, adding.typeId, { expiresOn: addingType.value?.termYears ? adding.expiresOn || null : null, notes: adding.notes }))
  if (!problem.value) adding.memberId = 0
}
const remove = async (memberId: number, t: QualificationType) => (await ask({ title: `Remove ${t.name}?`, yes: 'Remove', danger: true })) && run(() => api.removeHeld(memberId, t.id))

// The list of types.
const blank = () => ({ id: 0, name: '', short: '', category: '', termYears: 0, required: false, retired: false })
const editing = ref<QualificationType | null>(null)
async function saveType() {
  const t = editing.value
  if (!t) return
  const { id, ...input } = t
  await run(() => (id ? api.saveQualificationType(id, input) : api.addQualificationType(input)))
  if (!problem.value) editing.value = null
}
const print = () => window.print()
</script>

<template>
  <UiPageHeading title="Scouter readiness">
    <UiButton class="no-print" @click="print">Print</UiButton>
  </UiPageHeading>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="q">
    <form v-if="adding.memberId" class="form panel no-print" @submit.prevent="save">
      <h2>{{ q.people.find((p) => p.memberId === adding.memberId)?.name }}</h2>
      <div class="row">
        <UiField v-slot="fl" label="Qualification"><select :id="fl.id" class="ui-input" v-model.number="adding.typeId" required @change="pickType">
            <option :value="0" disabled>Choose…</option>
            <option v-for="t in q.types.filter((x) => !x.retired || x.id === adding.typeId)" :key="t.id" :value="t.id">{{ t.category ? `${t.category}: ` : '' }}{{ t.name }}</option>
          </select></UiField>
        <UiInput v-if="addingType?.termYears" v-model="adding.expiresOn" type="date" required label="Runs out" />
      </div>
      <div class="row"><UiInput v-model="adding.notes" maxlength="300" label="Note" :required="false" /></div>
      <div class="row">
        <UiButton type="submit" :disabled="busy || !adding.typeId">Save</UiButton>
        <UiButton variant="link" @click="adding.memberId = 0">Cancel</UiButton>
      </div>
    </form>
    <UiTabs v-model="tab" label="Scouter readiness" :tabs="[{ id: 'ready', label: 'Who is ready' }, { id: 'screening', label: 'Screening', ...(gaps ? { count: gaps } : {}) }, { id: 'held', label: 'Everything held' }]">
      <template #ready><ReadinessView :key="stamp" embedded /></template>
      <template #screening>
        <p v-if="!required.length" class="quiet">Nothing is marked as screening yet. Mark a kind of qualification under “Everything held”.</p>
      <section v-if="required.length" aria-label="Screening">
        <h2>Screening <span class="count" :class="{ owing: gaps }">{{ gaps ? `${gaps} missing or run out` : 'complete' }}</span></h2>
        <div class="scroll-x">
          <table class="screening">
            <thead><tr><th>Scouter</th><th v-for="t in required" :key="t.id">{{ t.name }}</th></tr></thead>
            <tbody>
              <tr v-for="p in scouters" :key="p.memberId">
                <td><RouterLink :to="`/members/${p.memberId}`">{{ p.name }}</RouterLink></td>
                <td v-for="t in required" :key="t.id" :data-label="t.name" :class="heldBy(p, t.id) ? stateOf(heldBy(p, t.id)!.expiresOn) : 'expired'">
                  <template v-if="heldBy(p, t.id)">{{ heldBy(p, t.id)!.expiresOn ? (stateOf(heldBy(p, t.id)!.expiresOn) === 'expired' ? 'Ran out ' : 'to ') + day(heldBy(p, t.id)!.expiresOn) : '✓' }}</template>
                  <template v-else>Missing</template>
                  <UiButton v-if="q.may.change && (!heldBy(p, t.id) || stateOf(heldBy(p, t.id)!.expiresOn) !== 'ok')" variant="link" class="no-print" @click="open(p.memberId, t.id); pickType()">Record</UiButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      </template>
      <template #held>
      <section v-if="running.length" aria-label="Running out">
        <h2>Running out <span class="count">{{ running.length }}</span></h2>
        <ul class="plain-list">
          <li v-for="x in running" :key="`${x.p.memberId}-${x.h.qualificationId}`" :class="x.state">
            {{ x.p.name }}: {{ x.t!.name }} <span class="quiet">{{ x.state === 'expired' ? 'ran out' : 'runs out' }} {{ day(x.h.expiresOn) }}</span>
            <UiButton v-if="q.may.change" variant="link" class="no-print" @click="open(x.p.memberId, x.h.qualificationId, x.h.expiresOn, x.h.notes)">Renew</UiButton>
          </li>
        </ul>
      </section>


      <section aria-label="People">
        <h2>By person</h2>
        <div v-for="p in q.people" :key="p.memberId" class="task-card" :class="{ quiet: !p.active }">
          <div class="heading">
            <strong><RouterLink :to="`/members/${p.memberId}`">{{ p.name }}</RouterLink><UiTag v-if="p.kind !== 'leader'">{{ p.kind }}</UiTag><UiTag v-if="!p.active">Left</UiTag></strong>
            <UiButton v-if="q.may.change" variant="link" class="no-print" @click="open(p.memberId)">Add</UiButton>
          </div>
          <p v-if="!p.held.length" class="quiet">Nothing recorded.</p>
          <ul v-else class="plain-list quals">
            <li v-for="x in sorted(p)" :key="x.t.id" :class="stateOf(x.h.expiresOn)">
              <span class="what">{{ x.t.name }}</span>
              <span v-if="x.h.expiresOn" class="quiet small">{{ stateOf(x.h.expiresOn) === 'expired' ? 'ran out' : 'to' }} {{ day(x.h.expiresOn) }}</span>
              <span v-if="x.h.notes" class="quiet small">· {{ x.h.notes }}</span>
              <span v-if="q.may.change" class="acts">
                <UiButton variant="link" class="no-print" @click="open(p.memberId, x.t.id, x.h.expiresOn, x.h.notes)">Change</UiButton>
                <UiButton variant="link" class="no-print" :disabled="busy" @click="remove(p.memberId, x.t)">Remove</UiButton>
              </span>
            </li>
          </ul>
        </div>
      </section>

      <details v-if="q.may.change" class="resources no-print">
        <summary>Kinds of qualification</summary>
        <table class="stock">
          <thead><tr><th>Name</th><th>Group</th><th>Lasts</th><th>Screening</th><th></th></tr></thead>
          <tbody>
            <tr v-for="t in q.types" :key="t.id" :class="{ quiet: t.retired }">
              <td>{{ t.name }}</td><td>{{ t.category }}</td><td>{{ t.termYears ? `${t.termYears} ${t.termYears === 1 ? 'year' : 'years'}` : '' }}</td><td>{{ t.required ? '✓' : '' }}</td>
              <td><UiButton variant="link" @click="editing = { ...t }">Change</UiButton></td>
            </tr>
          </tbody>
        </table>
        <UiButton v-if="!editing" @click="editing = blank()">Add a kind</UiButton>
        <form v-if="editing" class="form panel" @submit.prevent="saveType">
          <div class="row">
            <UiInput v-model="editing.name" maxlength="100" required label="Name" />
            <UiInput v-model="editing.category" maxlength="40" label="Group" :required="false" />
            <UiInput v-model.number="editing.termYears" type="number" min="0" max="20" required label="Lasts (years)" />
          </div>
          <UiCheck v-model="editing.required">Screening: every Scouter needs it</UiCheck>
          <UiCheck v-if="editing.id" v-model="editing.retired">No longer used</UiCheck>
          <div class="row">
            <UiButton type="submit" :disabled="busy">Save</UiButton>
            <UiButton variant="link" @click="editing = null">Cancel</UiButton>
          </div>
        </form>
      </details>
      </template>
    </UiTabs>
  </template>
</template>
