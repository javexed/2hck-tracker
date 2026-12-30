<script setup lang="ts">
// The task board: what needs doing, who has it, and by when.
import { computed, reactive, ref } from 'vue'
import { TASK_STATUS_LABELS, type Planning, type TaskInput, type TaskStatus } from 'shared'
import { api, problemText } from '../api'
import { day, today } from '../lib/dates'
import { UiButton, UiEmpty, UiField, UiInput, UiNotice, UiTextarea, ask, toast } from '../ui'

const props = defineProps<{ plan: Planning }>()
const emit = defineEmits<{ update: [plan: Planning] }>()
type Task = Planning['tasks'][number]
const STATUSES: TaskStatus[] = ['todo', 'doing', 'done']
const by = computed(() => Object.fromEntries(STATUSES.map((s) => [s, props.plan.tasks.filter((t) => t.status === s)])) as Record<TaskStatus, Task[]>)
const problem = ref('')
const busy = ref(false)
const editing = ref<number | 'new' | null>(null)
const blank = (): TaskInput => ({ title: '', notes: '', who: '', dueOn: null, status: 'todo', eventId: null })
const f = reactive(blank())
function edit(t?: Task) {
  Object.assign(f, t ? { title: t.title, notes: t.notes, who: t.who, dueOn: t.dueOn, status: t.status, eventId: t.eventId } : blank())
  editing.value = t?.id ?? 'new'
}
async function run(action: () => Promise<Planning>, said?: string) {
  busy.value = true; problem.value = ''
  try { emit('update', await action()); if (said) toast(said); return true } catch (e) { problem.value = problemText(e); return false } finally { busy.value = false }
}
async function save() {
  const id = editing.value === 'new' ? null : editing.value
  if (await run(() => api.saveTask(id, { ...f, dueOn: f.dueOn || null }), 'Saved.')) editing.value = null
}
const move = (t: Task, status: TaskStatus) => run(() => api.saveTask(t.id, { title: t.title, notes: t.notes, who: t.who, dueOn: t.dueOn, eventId: t.eventId, status }))
const remove = async (t: Task) => { if (await ask({ title: `Remove “${t.title}”?`, body: 'The task is deleted.', yes: 'Remove', danger: true })) void run(() => api.removeTask(t.id), 'Removed.') }
const late = (t: Task) => t.status !== 'done' && !!t.dueOn && t.dueOn < today()
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <div v-if="plan.may.change && editing === null" class="row"><UiButton @click="edit()">Add a task</UiButton></div>
  <form v-if="editing !== null" class="form" @submit.prevent="save">
    <UiInput v-model="f.title" label="What needs doing" maxlength="150" />
    <div class="row">
      <UiInput v-model="f.who" label="Who" list="plan-scouters" maxlength="80" :required="false" />
      <datalist id="plan-scouters"><option v-for="s in plan.scouters" :key="s" :value="s" /></datalist>
      <UiInput v-model="f.dueOn" label="By" type="date" :required="false" />
      <UiField v-slot="fl" label="For event"><select :id="fl.id" v-model="f.eventId" class="ui-input"><option :value="null">None</option><option v-for="e in plan.events" :key="e.id" :value="e.id">{{ e.title }} ({{ day(e.startsAt) }})</option></select></UiField>
    </div>
    <UiTextarea v-model="f.notes" label="Notes" :rows="2" maxlength="2000" :required="false" />
    <div class="row"><UiButton type="submit" :busy="busy">Save</UiButton><UiButton variant="link" @click="editing = null">Cancel</UiButton></div>
  </form>
  <UiEmpty v-if="!plan.tasks.length && editing === null" title="No tasks yet">Add what needs doing before the next meeting or camp, and who has it.</UiEmpty>
  <div v-else class="board">
    <section v-for="s in STATUSES" :key="s" :aria-label="TASK_STATUS_LABELS[s]">
      <h2>{{ TASK_STATUS_LABELS[s] }} <span class="quiet">{{ by[s].length }}</span></h2>
      <article v-for="t in by[s]" :key="t.id" class="task" :class="{ done: s === 'done' }">
        <strong>{{ t.title }}</strong>
        <div class="quiet small">
          <template v-if="t.who">{{ t.who }}</template><template v-if="t.who && t.dueOn"> · </template>
          <span v-if="t.dueOn" :class="{ late: late(t) }">{{ late(t) ? 'was due' : 'by' }} {{ day(`${t.dueOn}T12:00:00`) }}</span>
          <template v-if="t.eventId"> · <RouterLink :to="`/events/${t.eventId}`">{{ t.eventTitle }}</RouterLink></template>
        </div>
        <p v-if="t.notes" class="pre">{{ t.notes }}</p>
        <div v-if="plan.may.change" class="row no-print">
          <UiButton v-if="s === 'todo'" variant="soft" :disabled="busy" @click="move(t, 'doing')">Start</UiButton>
          <UiButton v-if="s !== 'done'" variant="soft" :disabled="busy" @click="move(t, 'done')">Done</UiButton>
          <UiButton v-if="s !== 'todo'" variant="link" :disabled="busy" @click="move(t, s === 'done' ? 'doing' : 'todo')">Back</UiButton>
          <UiButton variant="link" @click="edit(t)">Change</UiButton>
          <UiButton variant="link" :disabled="busy" @click="remove(t)">Remove</UiButton>
        </div>
      </article>
      <p v-if="!by[s].length" class="quiet small">Nothing here.</p>
    </section>
  </div>
</template>

<style scoped>
.board { display: grid; gap: var(--space-4); margin-top: var(--space-4); }
@media (min-width: 900px) { .board { grid-template-columns: repeat(3, 1fr); align-items: start; } }
.board h2 { font-size: 1rem; margin: 0 0 var(--space-2); }
.task { border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: var(--space-3); margin-bottom: var(--space-2); }
.task.done strong { text-decoration: line-through; color: var(--quiet); }
.task p { margin: var(--space-2) 0 0; }
.task .row { margin-top: var(--space-2); }
.late { color: var(--problem, #b42318); font-weight: 600; }
.pre { white-space: pre-wrap; }
</style>
