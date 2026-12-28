<script setup lang="ts">
// The emergency response plan of one event: where it is, the hospital and the way there, first aiders, risks.
// The copies to print are at the top; the families' contacts and health details are on their own page.
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { STANDARD_RISKS, type EventDetail, type EventPlanInput, type EventRisk, type Hospitals, type Spot } from 'shared'
import { api, ApiError, problemText } from '../api'
import { when } from '../lib/dates'
import { forgetFile, lastFile, saveFile } from '../lib/download'
import { useSession } from '../stores/session'

const props = defineProps<{ id: number }>()
const router = useRouter()
const session = useSession()
// Come from the activity form: saving goes back to it.
const forForm = useRoute().query.then === 'form'
const event = ref<EventDetail | null>(null)
const problem = ref('')
const busy = ref(false)
const f = ref({ firstAiders: '', hospital: '', meetingPoint: '', evacuation: '', emergencyDriver: '', equipment: '', risks: [] as EventRisk[] })
const where = computed(() => event.value?.location ?? '')
/** Who of those going holds first aid in date: what the plan prints while "First aiders" is left blank. */
const aidersGoing = ref('')
/** What is on file, to tell whether anything on the page has changed. */
const saved = ref('')
/** The hospital chosen on the map and the way to it: kept with the plan so its PDF can draw them. */
const route = computed(() => (pin.value && chosen.value ? { name: chosen.value.name, lat: chosen.value.lat, lon: chosen.value.lon, line: road.value } : null))
const input = (): EventPlanInput => ({ ...f.value, risks: f.value.risks.filter((r) => r.risk.trim()), pin: pin.value, route: route.value })
const dirty = computed(() => !!event.value && JSON.stringify(input()) !== saved.value)
onMounted(async () => {
  try {
    const e = await api.event(props.id)
    f.value = { firstAiders: e.firstAiders, hospital: e.hospital, meetingPoint: e.meetingPoint, evacuation: e.evacuation, emergencyDriver: e.emergencyDriver, equipment: e.equipment, risks: e.risks.map((r) => ({ ...r })) }
    pin.value = e.pin
    if (e.pin && e.route) {
      chosen.value = { name: e.route.name, lat: e.route.lat, lon: e.route.lon, address: '', phone: '', km: 0, emergency: true }
      road.value = e.route.line
    }
    aidersGoing.value = e.firstAidersGoing
    event.value = e
    saved.value = JSON.stringify(input())
    // A plan with a pin opens with its map up: the pin, the hospital chosen and the way to it are there to see.
    if (e.pin) void openMap()
  } catch (e) {
    problem.value = problemText(e)
  }
})
onBeforeRouteLeave(() => !dirty.value || confirm('Leave without saving the changes to the plan?'))
onBeforeUnmount(forgetFile)

// The map: a pin where the outing is, the hospitals near it, and the way to the one chosen.
// Nothing is asked of OpenStreetMap until the map is opened.
type Hospital = Hospitals['hospitals'][number]
const PlaceMap = defineAsyncComponent(() => import('../components/PlaceMap.vue'))
const pin = ref<Spot | null>(null)
const mapOpen = ref(false)
const near = ref<Hospitals | null>(null)
const chosen = ref<Hospital | null>(null)
const road = ref<[number, number][]>([])
const looking = ref(false)
const lookProblem = ref('')
/** What was last written into the box for the leader: kept in step with the pin only while they have not changed it. */
const drafted = ref('')
const stale = ref(false)
async function look(what: () => Promise<void>) {
  looking.value = true
  lookProblem.value = ''
  try {
    await what()
  } catch (e) {
    lookProblem.value = problemText(e)
  } finally {
    looking.value = false
  }
}
/** Open the map at the pin, or where the map finds the words under "Where". */
async function openMap() {
  mapOpen.value = true
  await look(async () => {
    if (pin.value) near.value = await api.hospitals(pin.value)
    else if (where.value.trim().length >= 3) {
      try {
        near.value = await api.hospitals(where.value.trim())
        pin.value = near.value.spot
      } catch (e) {
        // A place the map does not know by name is set by hand.
        if (!(e instanceof ApiError) || e.status !== 404) throw e
        lookProblem.value = 'The map does not know “Where” by name. Click the map where the outing is, or put a street address or the nearest town under “Where”.'
      }
    }
  })
}
/** The pin was dragged, or the map clicked: the hospitals near it, and the way to the one chosen, follow. */
async function movePin(spot: Spot) {
  pin.value = spot
  await look(async () => {
    near.value = await api.hospitals(spot)
    if (chosen.value) await draft(chosen.value, false)
  })
}
const choose = (h: Hospital) => look(() => draft(h, true))
/** Write the hospital and the way there into the box. Words the leader changed by hand are replaced only when they ask. */
async function draft(h: Hospital, replace: boolean) {
  chosen.value = h
  if (!pin.value) return
  const line = [h.name, h.address, h.phone].filter(Boolean).join(', ')
  let text = line
  try {
    const way = await api.directions(pin.value, { lat: h.lat, lon: h.lon })
    road.value = way.line
    text = `${line}\n\nBy road from ${where.value.trim() || 'the pin on the map'}: ${way.km} km, about ${way.minutes} min.\n${way.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\nRoute from OpenStreetMap: check it before the outing.`.slice(0, 4000)
  } catch (e) {
    road.value = []
    lookProblem.value = `${problemText(e)} The hospital is filled in without directions.`
  }
  const untouched = !f.value.hospital.trim() || f.value.hospital === drafted.value
  if (replace || untouched) {
    f.value.hospital = drafted.value = text
    stale.value = false
  } else {
    drafted.value = text
    stale.value = true
  }
}
function redraft() {
  f.value.hospital = drafted.value
  stale.value = false
}
function clearPin() {
  pin.value = null
  near.value = null
  chosen.value = null
  road.value = []
  mapOpen.value = false
}
const addingRisk = ref('')
function addRisk() {
  const pick = addingRisk.value
  addingRisk.value = ''
  if (pick === 'own') f.value.risks.push({ risk: '', plan: '', lead: '' })
  else if (pick !== '') f.value.risks.push({ ...standard.value[Number(pick)]! })
}
// The troop's own list of risks when IT has written one; the built-in list until it loads.
const standard = ref<EventRisk[]>(STANDARD_RISKS)
onMounted(async () => {
  standard.value = (await api.risks().catch(() => null))?.risks ?? STANDARD_RISKS
})
async function store() {
  await api.savePlan(props.id, input())
  saved.value = JSON.stringify(input())
}
async function save() {
  busy.value = true
  problem.value = ''
  try {
    await store()
    await router.replace(forForm ? `/events/${props.id}/form` : `/events/${props.id}`)
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
/** A copy to print: what is on the page is saved first, so the PDF never shows an older plan. */
async function pdf(contacts: boolean) {
  busy.value = true
  problem.value = ''
  try {
    if (dirty.value) await store()
    saveFile(await api.emergencyPlan(props.id, contacts), `emergency-response-plan-${props.id}${contacts ? '-leaders-copy' : '-for-approval'}.pdf`, `/api/events/${props.id}/emergency-plan.pdf?inline=true${contacts ? '' : '&contacts=false'}`)
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
</script>

<template>
  <p><RouterLink :to="forForm ? `/events/${id}/form` : `/events/${id}`">← {{ forForm ? 'Activity form' : 'Event' }}</RouterLink></p>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <form v-if="event" class="form" @submit.prevent="save">
    <h1>Emergency response plan</h1>
    <dl class="facts">
      <dt>Outing</dt><dd>{{ event.title }}</dd>
      <dt>When</dt><dd>{{ when(event.startsAt, event.endsAt, event.allDay) }}</dd>
      <dt>Where</dt><dd>{{ event.location || 'Not said yet: set it on the event' }}</dd>
    </dl>
    <div class="row plan-copies">
      <button type="button" class="soft" :disabled="busy" @click="pdf(false)">Copy for approval (PDF)</button>
      <button v-if="session.may('private')" type="button" class="soft" :disabled="busy" @click="pdf(true)">Leaders' copy with contacts (PDF)</button>
      <RouterLink v-if="session.may('private')" :to="`/events/${id}/emergency`">Contacts and health details</RouterLink>
      <span v-if="busy" class="quiet small">Preparing…</span>
    </div>
    <p v-if="lastFile" class="notice no-print" role="status">Saved to your downloads as <strong>{{ lastFile.name }}</strong>. Cannot find it? <a :href="lastFile.url" target="_blank" rel="noopener">Open it here</a>.</p>
      <label>First aiders<input v-model="f.firstAiders" maxlength="300" :placeholder="aidersGoing" /></label>
      <p v-if="!f.firstAiders.trim()" class="quiet small">{{ aidersGoing ? `Left blank, the plan names who is going with first aid in date: ${aidersGoing}.` : 'Nobody who has said yes holds first aid in date. Name the first aiders here once that changes, or it stays blank on the plan.' }}</p>
      <label>Emergency driver<input v-model="f.emergencyDriver" maxlength="200" /></label>
      <label>Nearest hospital, with directions<textarea v-model="f.hospital" :rows="f.hospital.length > 200 ? 10 : 3" maxlength="4000"></textarea></label>
      <div class="row">
        <button v-if="!mapOpen" type="button" class="soft" :disabled="looking" @click="openMap">{{ looking ? 'Looking…' : pin ? 'Show the map' : 'Find it on the map' }}</button>
        <template v-else>
          <span class="quiet small">{{ pin ? 'Drag the red pin, or click the map, to where the outing is. Hospitals are the green H marks.' : 'Click the map where the outing is.' }}</span>
          <button v-if="pin" type="button" class="link" @click="clearPin">Remove the pin</button>
        </template>
        <span v-if="looking && mapOpen" class="quiet small">Looking…</span>
        <span v-if="lookProblem" class="problem" role="alert">{{ lookProblem }}</span>
      </div>
      <p v-if="chosen && pin" class="chosen-line"><strong>Chosen on the map:</strong> {{ chosen.name }}<span class="quiet small"> · it and the way to it print on the plan's map</span></p>
      <PlaceMap v-if="mapOpen" :pin="pin" :hospitals="near?.hospitals ?? []" :chosen="chosen?.name ?? ''" :line="road" @pin="movePin" @choose="choose" />
      <p v-if="stale" class="row">
        <span class="quiet">The pin moved, and you have changed the directions by hand.</span>
        <button type="button" class="soft" @click="redraft">Write them again from the pin</button>
      </p>
      <ul v-if="mapOpen && near" class="plain hospitals">
        <li v-if="near.found" class="quiet small">The map put “Where” at {{ near.found }}. Move the pin if that is not it.</li>
        <li v-for="h in near.hospitals" :key="h.name + h.km">
          <button type="button" class="link" @click="choose(h)">{{ h.name }}</button>
          <span class="quiet small"> {{ h.km }} km in a straight line<template v-if="h.address"> · {{ h.address }}</template><template v-if="!h.emergency"> · check it has an emergency department</template><template v-if="chosen?.name === h.name"> · chosen</template></span>
        </li>
        <li v-if="!near.hospitals.length" class="quiet">No hospital within 100 km on the map.</li>
      </ul>
      <label>Meeting point<input v-model="f.meetingPoint" maxlength="300" /></label>
      <label>Evacuation: exits, and where to shelter<textarea v-model="f.evacuation" rows="3" maxlength="2000"></textarea></label>
      <label>Equipment in use: knives, axes, stoves<textarea v-model="f.equipment" rows="2" maxlength="2000"></textarea></label>
      <h3>Risks</h3>
      <div v-for="(r, i) in f.risks" :key="i" class="risk">
        <label>Risk<input v-model="r.risk" maxlength="300" /></label>
        <label>How it is handled<textarea v-model="r.plan" rows="3" maxlength="1500"></textarea></label>
        <div class="row">
          <label>Lead<input v-model="r.lead" maxlength="100" /></label>
          <button type="button" class="link" @click="f.risks.splice(i, 1)">Remove</button>
        </div>
      </div>
      <label v-if="f.risks.length < 30">Add a risk
        <select v-model="addingRisk" @change="addRisk">
          <option value="">Choose…</option>
          <option v-for="(r, i) in standard" :key="r.risk" :value="String(i)" :disabled="f.risks.some((x) => x.risk === r.risk)">{{ r.risk }}</option>
          <option value="own">Another, in your own words</option>
        </select>
      </label>
    <div class="row">
      <button type="submit" :disabled="busy">{{ busy ? 'Saving…' : forForm ? 'Save and go back to the form' : 'Save' }}</button>
      <span v-if="dirty" class="quiet small">Not saved yet.</span>
    </div>
  </form>
</template>
