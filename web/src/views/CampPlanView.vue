<script setup lang="ts">
// A camp's plan: the timetable, who is on which duty, the menu with its
// shopping list, and what to bring. Leaders who run the calendar change it;
// a scout suggests a block or a change, and a leader agrees to it.
import { computed, onMounted, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { PROGRAM_AREAS, USUAL_DUTIES, USUAL_KIT, type CampBlock, type CampBlockInput, type CampPlan } from 'shared'
import { api, problemText } from '../api'
import { when } from '../lib/dates'
import { toast } from '../lib/toast'
import CampBlockForm from '../components/CampBlockForm.vue'
import { useSession } from '../stores/session'
import { UiButton, UiField, UiInput, UiNotice, UiPageHeading, UiTag, ask } from '../ui'

const session = useSession()

const props = defineProps<{ id: number }>()
const plan = ref<CampPlan | null>(null)
const problem = ref('')
const busy = ref(false)

// Days and times as people read them.
const dayName = (i: number, long = true) => {
  const d = new Date(`${plan.value!.firstDay}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + i)
  return d.toLocaleDateString('en-CA', { weekday: long ? 'long' : 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}
const days = computed(() => Array.from({ length: plan.value?.days ?? 0 }, (_, i) => i))
/** One more day can always be planned: a camp that runs longer than the calendar says. */
const dayChoices = computed(() => [...days.value, days.value.length].filter((d) => d <= 30).map((d) => dayName(d)))
const clock = (t: string) => {
  const [h, m] = t.split(':').map(Number) as [number, number]
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'a.m.' : 'p.m.'}`
}
const span = (b: CampBlock) => (b.ends ? `${clock(b.starts)} – ${clock(b.ends)}` : clock(b.starts))
const areaName = (id: string) => PROGRAM_AREAS.find((a) => a.id === id)?.name ?? ''
const badgeWork = (b: CampBlock) => [...new Set(b.requirements.map((r) => r.badgeName))].map((name) => `${name}: ${b.requirements.filter((r) => r.badgeName === name).map((r) => r.code).join(', ')}`).join(' · ')

// The timetable: what is agreed and new ideas in time order; a suggested change sits under the block it is about.
const onDay = (d: number) => plan.value!.blocks.filter((b) => b.day === d && b.replaces === null)
const changesTo = (b: CampBlock) => plan.value!.blocks.filter((c) => c.replaces === b.id)
const agreed = computed(() => plan.value?.blocks.filter((b) => b.status === 'agreed') ?? [])
const waiting = computed(() => plan.value?.blocks.filter((b) => b.status === 'suggested').length ?? 0)

// The form: a new block on a day, a block being changed, or a scout's suggested change to one.
type Open = { mode: 'new' | 'edit' | 'change'; day: number; block: CampBlock | null }
const open = ref<Open | null>(null)
const blank = (day: number): CampBlockInput => ({ day, starts: '', ends: '', kind: 'activity', title: '', notes: '', lead: '', menu: '', shopping: '', area: '', requirementIds: [] })
const asInput = (b: CampBlock): CampBlockInput => ({ day: b.day, starts: b.starts, ends: b.ends, kind: b.kind, title: b.title, notes: b.notes, lead: b.lead, menu: b.menu, shopping: b.shopping, area: b.area as CampBlockInput['area'], requirementIds: b.requirements.map((r) => r.id) })
const formStart = computed(() => (open.value?.block ? asInput(open.value.block) : blank(open.value?.day ?? 0)))
const formHeading = computed(() => {
  const o = open.value
  if (!o) return ''
  if (o.mode === 'new') return plan.value!.may.edit ? `Add to ${dayName(o.day)}` : `Suggest something for ${dayName(o.day)}`
  return o.mode === 'change' ? `Suggest a change to "${o.block!.title}"` : `Change "${o.block!.title}"`
})
const isOpen = (mode: Open['mode'], b: CampBlock) => open.value?.mode === mode && open.value.block?.id === b.id

async function load() {
  plan.value = await api.camp(props.id)
  resetLists()
}
async function act(what: () => Promise<unknown>, done: string) {
  busy.value = true
  problem.value = ''
  try {
    await what()
    await load()
    open.value = null
    toast(done)
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
function saveBlock(input: CampBlockInput) {
  const o = open.value!
  const leader = plan.value!.may.edit
  if (o.mode === 'edit') return act(() => api.saveCampBlock(props.id, o.block!.id, input), 'Saved')
  return act(() => api.addCampBlock(props.id, o.mode === 'change' ? { ...input, replaces: o.block!.id } : input), leader ? 'Added to the timetable' : 'Suggestion sent to the Scouters')
}
const remove = async (b: CampBlock) => {
  const mine = b.status === 'suggested' && b.mine && !plan.value!.may.edit
  const question = b.status === 'agreed' ? `Take "${b.title}" off the timetable?` : mine ? `Withdraw your suggestion "${b.title}"?` : `Decline the suggestion "${b.title}"?`
  if (await ask({ title: question, yes: b.status === 'agreed' ? 'Take off' : mine ? 'Withdraw' : 'Decline', danger: true })) void act(() => api.dropCampBlock(props.id, b.id), b.status === 'agreed' ? 'Taken off the timetable' : mine ? 'Suggestion withdrawn' : 'Suggestion declined')
}
const accept = (b: CampBlock) => act(() => api.acceptCampBlock(props.id, b.id), b.replaces === null ? 'Added to the timetable' : 'Change made')

// Starting from an earlier camp.
const copyFrom = ref(0)
const empty = computed(() => !!plan.value && !agreed.value.length && !plan.value.roster.length && !plan.value.gearPersonal.length && !plan.value.gearTroop.length)
const copy = () => copyFrom.value && act(() => api.copyCamp(props.id, copyFrom.value), 'Plan copied. Change what differs this time.')

// Duties and what to bring: changed here, then saved together.
const roster = ref<{ duty: string; who: string[] }[]>([])
const kit = ref('')
const gear = ref<{ item: string; who: string; packed: boolean }[]>([])
const tents = ref<{ name: string; who: string[] }[]>([])
const rides = ref<{ driver: string; seats: number; who: string[]; note: string }[]>([])
const editing = ref(false)
/** Who sleeps and rides where is the Scouters' to change. */
const places = computed(() => editing.value && !!plan.value?.may.edit)
const everyone = computed(() => [...(plan.value?.goingNames.youth ?? []), ...(plan.value?.goingNames.adults ?? [])])
const unplaced = (list: { who: string[] }[], also: string[] = []) => everyone.value.filter((n) => !also.includes(n) && !list.some((x) => x.who.includes(n)))
const noTent = computed(() => unplaced(tents.value))
const noRide = computed(() => unplaced(rides.value, rides.value.map((r) => r.driver.trim())))
const mixed = (t: { who: string[] }) => t.who.some((n) => plan.value!.goingNames.youth.includes(n)) && t.who.some((n) => plan.value!.goingNames.adults.includes(n))
const full = (r: { seats: number; who: string[] }) => r.who.length > r.seats
function put(list: string[], e: Event) {
  const el = e.target as HTMLSelectElement
  if (el.value) list.push(el.value)
  el.value = ''
}
const lists = () => ({
  ...(plan.value?.may.edit ? {
    tents: tents.value.filter((t) => t.name.trim()).map((t) => ({ name: t.name.trim(), who: [...t.who] })),
    rides: rides.value.filter((r) => r.driver.trim()).map((r) => ({ driver: r.driver.trim(), seats: Math.min(60, Math.max(1, Math.round(Number(r.seats)) || 1)), who: [...r.who], note: r.note.trim() })),
  } : {}),
  roster: roster.value.filter((d) => d.duty.trim()).map((d) => ({ duty: d.duty.trim(), who: days.value.map((i) => (d.who[i] ?? '').trim()) })),
  gearPersonal: kit.value.split('\n').map((l) => l.trim()).filter(Boolean),
  gearTroop: gear.value.filter((g) => g.item.trim()).map((g) => ({ item: g.item.trim(), who: g.who.trim(), packed: g.packed })),
})
const savedLists = ref('')
function resetLists() {
  const p = plan.value!
  roster.value = p.roster.map((d) => ({ duty: d.duty, who: days.value.map((i) => d.who[i] ?? '') }))
  kit.value = p.gearPersonal.join('\n')
  gear.value = p.gearTroop.map((g) => ({ ...g }))
  tents.value = p.tents.map((t) => ({ name: t.name, who: [...t.who] }))
  rides.value = p.rides.map((r) => ({ ...r, who: [...r.who] }))
  savedLists.value = JSON.stringify(lists())
}
const dirty = computed(() => !!plan.value && JSON.stringify(lists()) !== savedLists.value)
const saveLists = async () => {
  await act(() => api.saveCampLists(props.id, lists()), 'Saved')
  if (!problem.value) editing.value = false
}
function cancelLists() {
  resetLists()
  editing.value = false
}
const usualDuties = () => (roster.value = [...roster.value, ...USUAL_DUTIES.filter((d) => !roster.value.some((r) => r.duty === d)).map((duty) => ({ duty, who: days.value.map(() => '') }))])
/** Each patrol takes each duty in turn, a day at a time. */
function rotate() {
  const patrols = plan.value!.patrols
  if (!patrols.length) return
  roster.value = roster.value.map((d, row) => ({ duty: d.duty, who: days.value.map((i) => patrols[(row + i) % patrols.length]!) }))
}
const usualKit = () => (kit.value = [...new Set([...kit.value.split('\n').map((l) => l.trim()).filter(Boolean), ...USUAL_KIT])].join('\n'))

// The menu and the shopping list come from the meals on the timetable.
const meals = computed(() => agreed.value.filter((b) => b.kind === 'meal'))
const shopping = computed(() => meals.value.filter((m) => m.shopping.trim()).map((m) => ({ meal: `${dayName(m.day, false)}, ${m.title}`, items: m.shopping.split('\n').map((l) => l.trim()).filter(Boolean) })))
const mouths = computed(() => (plan.value ? plan.value.going.youth + plan.value.going.adults : 0))

// A scout's own packing: ticks kept on this device only.
const KEY = `tracker.packed.${props.id}`
const packed = ref<string[]>(JSON.parse(localStorage.getItem(KEY) ?? '[]'))
function pack(item: string, on: boolean) {
  packed.value = on ? [...packed.value, item] : packed.value.filter((p) => p !== item)
  localStorage.setItem(KEY, JSON.stringify(packed.value))
}

onMounted(async () => {
  try {
    await load()
  } catch (e) {
    problem.value = problemText(e)
  }
})
onBeforeRouteLeave(async () => !dirty.value || (await ask({ title: 'Leave without saving?', body: 'The changes to the duties and lists are lost.', yes: 'Leave' })))
const print = () => window.print()
</script>

<template>
  <p class="no-print"><RouterLink :to="`/events/${id}`">← Event</RouterLink></p>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <div v-if="plan" class="camp">
    <UiPageHeading title="Camp plan">
      <UiButton variant="soft" class="no-print" @click="print">Print</UiButton>
    </UiPageHeading>
    <p><strong>{{ plan.event.title }}</strong> · {{ when(plan.event.startsAt, plan.event.endsAt, plan.event.allDay) }}<template v-if="plan.event.location"> · {{ plan.event.location }}</template></p>
    <p class="quiet">Going so far: {{ plan.going.youth }} youth and {{ plan.going.adults }} adults.</p>
    <UiNotice v-if="plan.may.suggest" tone="info" class="no-print">This is your camp to plan. Suggest an activity or a meal for any day, or a change to something already here. The Scouters look at every suggestion.</UiNotice>
    <UiNotice v-if="plan.may.edit && waiting" tone="info" class="no-print"><strong>{{ waiting }}</strong> {{ waiting === 1 ? `suggestion from a ${session.words.youth} is` : `suggestions from ${session.words.youth}s are` }} waiting below, marked with a dashed line.</UiNotice>

    <div v-if="plan.may.edit && empty && plan.sources.length" class="panel no-print">
      <UiField v-slot="fl" label="Start from an earlier camp"><select :id="fl.id" class="ui-input" v-model.number="copyFrom">
          <option :value="0">Choose…</option>
          <option v-for="s in plan.sources" :key="s.id" :value="s.id">{{ s.title }} ({{ when(s.startsAt, null, true) }})</option>
        </select></UiField>
      <div class="row tight"><UiButton :disabled="!copyFrom || busy" @click="copy">Copy its plan</UiButton><span class="quiet small">Its timetable, duties and lists come across; the days line up from the first day.</span></div>
    </div>

    <section aria-label="Timetable">
      <h2>Timetable</h2>
      <div v-for="d in days" :key="d" class="camp-day">
        <h3>{{ dayName(d) }}</h3>
        <p v-if="!onDay(d).length" class="quiet small">Nothing planned yet.</p>
        <ul class="camp-blocks">
          <li v-for="b in onDay(d)" :key="b.id">
            <div class="camp-block" :class="[b.kind, { suggested: b.status === 'suggested' }]">
              <div class="time">{{ span(b) }}</div>
              <div class="body">
                <strong>{{ b.title }}</strong><UiTag v-if="b.kind === 'meal'">Meal</UiTag>
                <div v-if="b.status === 'suggested'" class="small"><em>Suggested by {{ b.mine ? 'you' : b.by || `a ${session.words.youth}` }}</em></div>
                <div v-if="b.menu" class="small multiline">{{ b.menu }}</div>
                <div v-if="b.lead" class="small quiet">Run by {{ b.lead }}</div>
                <div v-if="b.notes" class="small multiline">{{ b.notes }}</div>
                <div v-if="b.area || b.requirements.length" class="small quiet">{{ [areaName(b.area), badgeWork(b)].filter(Boolean).join(' · ') }}</div>
                <div class="row tight no-print acts">
                  <template v-if="plan.may.edit">
                    <UiButton v-if="b.status === 'suggested'" class="small" :disabled="busy" @click="accept(b)">Add it to the timetable</UiButton>
                    <UiButton variant="link" class="small" @click="open = { mode: 'edit', day: b.day, block: b }">Change</UiButton>
                    <UiButton variant="link" class="small" :disabled="busy" @click="remove(b)">{{ b.status === 'suggested' ? 'Decline' : 'Remove' }}</UiButton>
                  </template>
                  <template v-else-if="plan.may.suggest">
                    <template v-if="b.status === 'suggested' && b.mine">
                      <UiButton variant="link" class="small" @click="open = { mode: 'edit', day: b.day, block: b }">Change</UiButton>
                      <UiButton variant="link" class="small" :disabled="busy" @click="remove(b)">Withdraw</UiButton>
                    </template>
                    <UiButton v-else-if="b.status === 'agreed'" variant="link" class="small" @click="open = { mode: 'change', day: b.day, block: b }">Suggest a change</UiButton>
                  </template>
                </div>
              </div>
            </div>
            <div v-for="c in changesTo(b)" :key="c.id" class="camp-block change suggested">
              <div class="time">{{ c.day !== b.day ? `${dayName(c.day, false)}, ` : '' }}{{ span(c) }}</div>
              <div class="body">
                <div class="small"><em>{{ c.mine ? 'You suggest' : `${c.by || `A ${session.words.youth}`} suggests` }} this instead</em></div>
                <strong>{{ c.title }}</strong>
                <div v-if="c.menu" class="small multiline">{{ c.menu }}</div>
                <div v-if="c.lead" class="small quiet">Run by {{ c.lead }}</div>
                <div v-if="c.notes" class="small multiline">{{ c.notes }}</div>
                <div class="row tight no-print acts">
                  <template v-if="plan.may.edit">
                    <UiButton class="small" :disabled="busy" @click="accept(c)">Make the change</UiButton>
                    <UiButton variant="link" class="small" :disabled="busy" @click="remove(c)">Decline</UiButton>
                  </template>
                  <template v-else-if="c.mine">
                    <UiButton variant="link" class="small" @click="open = { mode: 'edit', day: c.day, block: c }">Change</UiButton>
                    <UiButton variant="link" class="small" :disabled="busy" @click="remove(c)">Withdraw</UiButton>
                  </template>
                </div>
              </div>
            </div>
            <CampBlockForm v-if="isOpen('edit', b) || isOpen('change', b) || changesTo(b).some((c) => isOpen('edit', c))" :key="`${open!.mode}-${open!.block!.id}`" :start="formStart" :badge-ids="[...new Set(open!.block!.requirements.map((r) => r.badgeId))]" :days="dayChoices" :suggesting="!plan.may.edit" :busy="busy" :heading="formHeading" @save="saveBlock" @cancel="open = null" />
          </li>
        </ul>
        <CampBlockForm v-if="open?.mode === 'new' && open.day === d" :start="formStart" :badge-ids="[]" :days="dayChoices" :suggesting="!plan.may.edit" :busy="busy" :heading="formHeading" @save="saveBlock" @cancel="open = null" />
        <UiButton v-else-if="plan.may.edit || plan.may.suggest" variant="soft" class="small no-print" @click="open = { mode: 'new', day: d, block: null }">{{ plan.may.edit ? 'Add' : 'Suggest something' }}</UiButton>
      </div>
    </section>

    <section aria-label="Duties">
      <div class="heading">
        <h2>Duties</h2>
        <UiButton v-if="plan.may.lists && !editing" variant="soft" class="small no-print" @click="editing = true">{{ plan.may.edit ? 'Change duties, tents, rides and lists' : 'Fill in duties and lists' }}</UiButton>
      </div>
      <p v-if="!roster.length" class="quiet small">{{ plan.may.lists ? 'No duties set yet.' : 'The Scouters have not set the duties yet.' }}</p>
      <div v-if="roster.length" class="scroll-x">
        <table class="duties">
          <thead><tr><th>Duty</th><th v-for="d in days" :key="d">{{ dayName(d, false) }}</th><th v-if="editing" class="no-print"></th></tr></thead>
          <tbody>
            <tr v-for="(r, i) in roster" :key="i">
              <template v-if="editing">
                <td><input class="ui-input" v-model="r.duty" maxlength="60" aria-label="Duty" /></td>
                <td v-for="d in days" :key="d"><input class="ui-input" v-model="r.who[d]" maxlength="80" list="camp-patrols" :aria-label="`${r.duty}, ${dayName(d)}`" /></td>
                <td class="no-print"><UiButton variant="link" class="small" @click="roster.splice(i, 1)">Remove</UiButton></td>
              </template>
              <template v-else>
                <th>{{ r.duty }}</th>
                <td v-for="d in days" :key="d">{{ r.who[d] }}</td>
              </template>
            </tr>
          </tbody>
        </table>
        <datalist id="camp-patrols"><option v-for="p in plan.patrols" :key="p" :value="p" /></datalist>
      </div>
      <div v-if="editing" class="row tight no-print">
        <UiButton variant="soft" class="small" @click="roster.push({ duty: '', who: days.map(() => '') })">Add a duty</UiButton>
        <UiButton v-if="USUAL_DUTIES.some((d) => !roster.some((r) => r.duty === d))" variant="soft" class="small" @click="usualDuties">Add the usual duties</UiButton>
        <UiButton v-if="roster.length && plan.patrols.length" variant="soft" class="small" @click="rotate">Take turns by {{ session.words.group }}</UiButton>
      </div>
    </section>

    <section v-if="tents.length || plan.may.lists" aria-label="Tents">
      <h2>Tents</h2>
      <p v-if="!tents.length" class="quiet small">{{ plan.may.edit ? 'No tents set yet.' : 'The Scouters have not set the tents yet.' }}</p>
      <div class="camp-groups">
        <div v-for="(t, i) in tents" :key="i" class="camp-group" :class="{ warn: mixed(t) }">
          <template v-if="places">
            <div class="row tight"><input class="ui-input" v-model="t.name" maxlength="40" aria-label="Tent name" /><UiButton variant="link" class="small" @click="tents.splice(i, 1)">Remove</UiButton></div>
            <ul class="plain-list">
              <li v-for="(n, j) in t.who" :key="n">{{ n }} <UiButton variant="link" class="small" :aria-label="`Take ${n} out of ${t.name}`" @click="t.who.splice(j, 1)">Take out</UiButton></li>
            </ul>
            <select class="ui-input" v-if="noTent.length" :aria-label="`Add someone to ${t.name}`" @change="put(t.who, $event)">
              <option value="">Add someone…</option>
              <option v-for="n in noTent" :key="n" :value="n">{{ n }}</option>
            </select>
          </template>
          <template v-else>
            <strong>{{ t.name }}</strong>
            <ul class="plain-list"><li v-for="n in t.who" :key="n">{{ n }}</li></ul>
          </template>
          <p v-if="plan.may.edit && mixed(t)" class="small late-text">Youth and adults in one tent. Scouts Canada keeps them apart, except a parent with their own child.</p>
        </div>
      </div>
      <p v-if="plan.may.edit && tents.length && noTent.length" class="small quiet">Not in a tent yet: {{ noTent.join(', ') }}</p>
      <UiButton v-if="places" variant="soft" class="small no-print" @click="tents.push({ name: `Tent ${tents.length + 1}`, who: [] })">Add a tent</UiButton>
    </section>

    <section v-if="rides.length || plan.may.lists" aria-label="Rides">
      <h2>Rides</h2>
      <p v-if="!rides.length" class="quiet small">{{ plan.may.edit ? 'No rides set yet.' : 'The Scouters have not set the rides yet.' }}</p>
      <div class="camp-groups">
        <div v-for="(r, i) in rides" :key="i" class="camp-group" :class="{ warn: full(r) }">
          <template v-if="places">
            <UiInput v-model="r.driver" maxlength="80" list="camp-adults" label="Driver" :required="false" />
            <UiInput v-model.number="r.seats" type="number" min="1" max="60" label="Seats for passengers" :required="false" />
            <UiInput v-model="r.note" maxlength="200" placeholder="Church lot, 6 p.m." label="Where and when" :required="false" />
            <ul class="plain-list">
              <li v-for="(n, j) in r.who" :key="n">{{ n }} <UiButton variant="link" class="small" :aria-label="`Take ${n} out of ${r.driver}'s car`" @click="r.who.splice(j, 1)">Take out</UiButton></li>
            </ul>
            <select class="ui-input" v-if="noRide.length" :aria-label="`Add someone to ${r.driver || 'this'} car`" @change="put(r.who, $event)">
              <option value="">Add a passenger…</option>
              <option v-for="n in noRide" :key="n" :value="n">{{ n }}</option>
            </select>
            <UiButton variant="link" class="small" @click="rides.splice(i, 1)">Remove this ride</UiButton>
          </template>
          <template v-else>
            <strong>{{ r.driver }}</strong> <span class="quiet small">{{ r.who.length }} of {{ r.seats }} seats</span>
            <div v-if="r.note" class="small">{{ r.note }}</div>
            <ul class="plain-list"><li v-for="n in r.who" :key="n">{{ n }}</li></ul>
          </template>
          <p v-if="plan.may.edit && full(r)" class="small late-text">More passengers than seats.</p>
        </div>
      </div>
      <datalist id="camp-adults"><option v-for="n in plan.goingNames.adults" :key="n" :value="n" /></datalist>
      <p v-if="plan.may.edit && rides.length && noRide.length" class="small quiet">No ride yet: {{ noRide.join(', ') }}</p>
      <UiButton v-if="places" variant="soft" class="small no-print" @click="rides.push({ driver: '', seats: 4, who: [], note: '' })">Add a ride</UiButton>
    </section>

    <section aria-label="Menu and shopping">
      <h2>Menu and shopping</h2>
      <p v-if="!meals.length" class="quiet small">Meals on the timetable show here with their menu and what to buy.</p>
      <table v-else class="menu">
        <tbody>
          <tr v-for="m in meals" :key="m.id"><th>{{ dayName(m.day, false) }}<br /><span class="quiet small">{{ clock(m.starts) }}</span></th><td><strong>{{ m.title }}</strong><div class="multiline">{{ m.menu || 'Menu not decided yet' }}</div></td></tr>
        </tbody>
      </table>
      <template v-if="shopping.length">
        <h3>Shopping list <span class="count">for {{ mouths }} going so far</span></h3>
        <div v-for="s in shopping" :key="s.meal" class="shop">
          <strong>{{ s.meal }}</strong>
          <ul class="plain-list"><li v-for="(item, i) in s.items" :key="i">☐ {{ item }}</li></ul>
        </div>
      </template>
    </section>

    <section aria-label="What to bring">
      <h2>What to bring</h2>
      <h3>Each {{ session.words.youth }}</h3>
      <template v-if="editing">
        <label class="no-print">One thing a line<textarea class="ui-input" v-model="kit" rows="10"></textarea></label>
        <UiButton variant="soft" class="small no-print" @click="usualKit">Add the usual kit list</UiButton>
      </template>
      <template v-else>
        <p v-if="!plan.gearPersonal.length" class="quiet small">No kit list yet.</p>
        <ul class="plain-checks">
          <li v-for="item in plan.gearPersonal" :key="item"><label class="check"><input type="checkbox" :checked="packed.includes(item)" @change="pack(item, ($event.target as HTMLInputElement).checked)" /> <span>{{ item }}</span></label></li>
        </ul>
        <p v-if="plan.gearPersonal.length" class="quiet small no-print">Your ticks stay on this device, to help you pack.</p>
      </template>
      <h3>The {{ session.words.unit }}</h3>
      <p v-if="!gear.length" class="quiet small">No {{ session.words.unit }} gear listed yet.</p>
      <table v-if="gear.length" class="gear">
        <thead><tr><th>Gear</th><th>Who brings it</th><th class="box">Packed</th><th v-if="editing" class="no-print"></th></tr></thead>
        <tbody>
          <tr v-for="(g, i) in gear" :key="i">
            <template v-if="editing">
              <td><input class="ui-input" v-model="g.item" maxlength="120" aria-label="Gear" /></td>
              <td><input class="ui-input" v-model="g.who" maxlength="80" aria-label="Who brings it" /></td>
              <td class="box"><input v-model="g.packed" type="checkbox" aria-label="Packed" /></td>
              <td class="no-print"><UiButton variant="link" class="small" @click="gear.splice(i, 1)">Remove</UiButton></td>
            </template>
            <template v-else><td>{{ g.item }}</td><td>{{ g.who }}</td><td class="box">{{ g.packed ? '☑' : '☐' }}</td></template>
          </tr>
        </tbody>
      </table>
      <UiButton v-if="editing" variant="soft" class="small no-print" @click="gear.push({ item: '', who: '', packed: false })">Add gear</UiButton>
    </section>

    <div v-if="editing" class="camp-save no-print">
      <UiButton :disabled="busy || !dirty" @click="saveLists">Save</UiButton>
      <UiButton variant="soft" @click="cancelLists">Cancel</UiButton>
      <span v-if="dirty" class="quiet small">Not saved yet.</span>
    </div>
  </div>
</template>
