<script setup lang="ts">
import { UiButton, UiInput, UiNotice, UiPageHeading, ask } from '../ui'
import { computed, onMounted, reactive, ref } from 'vue'
import type { MemberBadge, MemberDetail } from 'shared'
import { api, problemText } from '../api'
import { markup } from '../lib/markup'
import { day, today } from '../lib/dates'
import { useSession } from '../stores/session'

type Req = MemberBadge['requirements'][number]

const props = defineProps<{ id: number; badgeId: string }>()
const session = useSession()
const member = ref<MemberDetail | null>(null)
const progress = ref<MemberBadge | null>(null)
const problem = ref('')
const busy = ref(false)
const on = ref(today())
const note = ref('')
const tallyForm = reactive<Record<string, { kind: 'add' | 'set'; amount: number | null }>>({})

onMounted(async () => {
  try {
    ;[member.value, progress.value] = await Promise.all([api.member(props.id), api.memberBadge(props.id, props.badgeId)])
  } catch (e) {
    problem.value = problemText(e)
  }
})

async function run(action: () => Promise<MemberBadge>) {
  busy.value = true
  problem.value = ''
  try {
    progress.value = await action()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}

const may = computed(() => progress.value?.may ?? { signOff: false, markReady: false })
const name = computed(() => member.value?.firstName ?? '')

/** What tapping a requirement's circle does, if anything, for this person. */
function action(r: Req): { label: string; short?: string; quiet?: boolean; go: () => Promise<MemberBadge> } | null {
  if (!r.counts) return null
  const input = { on: on.value, notes: note.value }
  if (may.value.signOff) {
    if (r.how === 'signed')
      return { label: `Remove sign-off of ${r.code}`, go: async () => ((await ask({ title: `Remove the sign-off of ${r.code}?`, yes: 'Remove', danger: true })) ? api.unmark(props.id, r.id) : progress.value!) }
    if (r.how === 'rule') return null
    return { label: `Sign off ${r.code}`, go: () => api.mark(props.id, r.id, { state: 'done', ...input }) }
  }
  if (may.value.markReady) {
    const scout = session.me?.role === 'youth'
    // A scout's "done" waits for a parent; a parent's word sends it to the leaders.
    if (r.how === 'claimed') return scout
      ? { label: `Take back ${r.code}`, short: 'Take it back', quiet: true, go: () => api.unmark(props.id, r.id) }
      : { label: `Confirm ${r.code}: it is ready for review`, short: `Yes, ${name.value} did this`, go: () => api.mark(props.id, r.id, { state: 'ready', ...input }) }
    if (r.how === 'ready') return scout ? null : { label: `Take back ready for ${r.code}`, short: 'Take it back', quiet: true, go: () => api.unmark(props.id, r.id) }
    if (!r.done) return { label: `Ready for review: ${r.code}`, short: scout ? 'I did this' : `${name.value} did this`, go: () => api.mark(props.id, r.id, { state: 'ready', ...input }) }
  }
  return null
}

const form = (r: Req) => (tallyForm[r.id] ??= { kind: 'add', amount: null })
function addTally(r: Req) {
  const f = form(r)
  if (f.amount === null || Number.isNaN(f.amount)) return
  return run(async () => {
    const res = await api.addTally(props.id, r.id, { kind: f.kind, amount: f.amount!, on: on.value, notes: note.value })
    f.amount = null
    return res
  })
}

const removeTally = async (r: Req, entryId: number) => (await ask({ title: 'Remove this entry?', yes: 'Remove', danger: true })) && run(() => api.removeTally(props.id, r.id, entryId))
const award = () => run(() => api.award(props.id, props.badgeId, { on: on.value, notes: note.value }))
const unaward = async () => (await ask({ title: `Remove ${name.value}'s ${progress.value?.badge.name}?`, body: 'The award is taken back; the requirements stay signed off.', yes: 'Remove award', danger: true })) && run(() => api.unaward(props.id, props.badgeId))
/** A scout or parent: plain buttons with words, no date or note to fill in. */
// Events still to come, with how many of the open requirements each covers.
const coming = computed(() => {
  const by = new Map<number, { id: number; title: string; startsAt: string; n: number }>()
  for (const r of progress.value?.requirements ?? []) for (const e of r.coming) by.set(e.id, { ...e, n: (by.get(e.id)?.n ?? 0) + 1 })
  return [...by.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
})
const family = computed(() => !may.value.signOff && may.value.markReady)
const depth = (code: string) => (/^[A-Z]?\d+[a-z]$/.test(code) ? 1 : 0)
const by = (who: string) => (who ? ` by ${who}` : '')
</script>

<template>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="progress && member">
    <UiPageHeading :title="progress.badge.name" :back="{ to: `/members/${id}`, label: session.me?.role === 'youth' ? 'My badges' : `${member.firstName} ${member.lastName}` }">
      <template #icon><img v-if="progress.badge.hasImage" :src="`/api/badges/${progress.badge.id}/image`" alt="" width="72" height="72" /></template>
      <template #under>
        <p class="quiet">
          <template v-if="progress.award">Awarded {{ day(progress.award.at) }}{{ by(progress.award.recordedBy) }}<template v-if="progress.award.handedOn"> · handed out {{ day(`${progress.award.handedOn}T12:00:00`) }}</template><template v-else> · not handed out yet</template></template>
          <template v-else-if="progress.complete">Complete, not yet awarded</template>
          <template v-else>Under way</template>
          · <RouterLink :to="`/badges/${progress.badge.id}`">Guidance</RouterLink>
        </p>
      </template>
    </UiPageHeading>

    <p v-if="family && !progress.award" class="how">
      {{ session.me?.role === 'youth' ? 'Finished one? Tap “I did this”. A parent says yes, then a leader signs it off.' : `Tap “${name} did this” for what is finished. A leader then signs it off.` }}
    </p>
    <div v-if="may.signOff" class="row recordbar">
      <UiInput v-model="on" type="date" :max="today()" required label="Date" />
      <UiInput v-model="note" maxlength="500" label="Note" :required="false" />
      <template v-if="may.signOff">
        <UiButton v-if="!progress.award" :busy="busy" @click="award">Award</UiButton>
        <UiButton v-else variant="link" :disabled="busy" @click="unaward">Remove award</UiButton>
      </template>
    </div>

    <p v-for="c in coming" :key="c.id" class="coming-note">{{ c.n }} of these {{ c.n === 1 ? 'is' : 'are' }} planned for <RouterLink :to="`/events/${c.id}`">{{ c.title }}</RouterLink>, {{ day(c.startsAt) }}.</p>

    <ol class="requirements">
      <li v-for="r in progress.requirements" :key="r.id" :class="{ heading: !r.counts, sub: depth(r.code), done: r.done }">
        <button v-if="action(r) && !family" type="button" class="check tap" :aria-label="action(r)!.label" :title="action(r)!.label" :disabled="busy" @click="run(action(r)!.go)">
          {{ r.done ? '✓' : r.how === 'ready' ? '◐' : r.how === 'claimed' ? '◔' : '○' }}
        </button>
        <span v-else class="check" :aria-label="r.counts ? (r.done ? 'Done' : r.how === 'ready' ? 'Ready for review' : r.how === 'claimed' ? 'Waiting for a parent' : 'Not done') : undefined">
          <template v-if="r.counts">{{ r.done ? '✓' : r.how === 'ready' ? '◐' : r.how === 'claimed' ? '◔' : '○' }}</template>
        </span>
        <span class="code">{{ r.code }}</span>
        <div class="req-body">
          <div class="prose" v-html="markup(r.text)" />
          <p v-for="e in r.coming" :key="e.id" class="recorded coming">Coming up at <RouterLink :to="`/events/${e.id}`">{{ e.title }}</RouterLink>, {{ day(e.startsAt) }}</p>
          <p v-if="r.mark && r.how !== 'rule'" class="recorded">
            {{ r.how === 'ready' ? (family ? 'Waiting for a leader to sign it off, since' : 'Ready for review') : r.how === 'claimed' ? 'Waiting for a parent to say yes, since' : 'Signed off' }} {{ day(r.mark.event?.startsAt ?? r.mark.at) }}{{ by(r.mark.recordedBy) }}
            <template v-if="r.mark.event"> · <RouterLink :to="`/events/${r.mark.event.id}`">{{ r.mark.event.title }}</RouterLink></template>
            <template v-else-if="r.mark.notes"> · {{ r.mark.notes }}</template>
          </p>
          <p v-else-if="r.how === 'rule' && !r.tally" class="recorded">Counted automatically</p>
          <button v-if="family && action(r)" type="button" class="did" :class="{ link: action(r)!.quiet }" :disabled="busy" @click="run(action(r)!.go)">{{ action(r)!.short }}</button>
          <details v-if="r.tally">
            <summary>Total {{ r.tally.total }}</summary>
            <ul class="tally">
              <li v-for="e in r.tally.entries" :key="e.id">
                {{ day(e.event?.startsAt ?? e.at) }}: {{ e.kind === 'set' ? `set to ${e.amount}` : e.amount >= 0 ? `+${e.amount}` : e.amount }}{{ by(e.recordedBy) }}
                <template v-if="e.event"> · <RouterLink :to="`/events/${e.event.id}`">{{ e.event.title }}</RouterLink></template>
                <template v-else-if="e.notes"> · {{ e.notes }}</template>
                <UiButton v-if="may.signOff" variant="link" class="small" :disabled="busy" :aria-label="`Remove entry of ${day(e.at)}`" @click="removeTally(r, e.id)">Remove</UiButton>
              </li>
            </ul>
            <form v-if="may.signOff" class="row tight" @submit.prevent="addTally(r)">
              <select class="ui-input" v-model="form(r).kind" aria-label="Add or set">
                <option value="add">Add</option>
                <option value="set">Set total to</option>
              </select>
              <input v-model.number="form(r).amount" type="number" step="0.5" aria-label="Amount" class="ui-input short" required />
              <UiButton type="submit" :disabled="busy">Save</UiButton>
            </form>
          </details>
        </div>
      </li>
    </ol>
  </template>
</template>
