<script setup lang="ts">
// The names of one event's roll as big buttons: one tap signs a person in (saved with the time), another
// undoes it. Under "Going home" the same tap signs out those who are here. Taps made with no signal wait
// on the phone and are sent when it returns.
import { computed, ref } from 'vue'
import type { RollEvent } from 'shared'
import { door, tapped } from '../lib/doorQueue'
import { UiNotice, UiSegmented } from '../ui'

const props = defineProps<{ event: RollEvent; search?: boolean }>()
const leaving = defineModel<boolean>('leaving', { default: false })
const WAYS = [{ value: false, label: 'Arriving' }, { value: true, label: 'Going home' }]
const find = ref('')
type Person = RollEvent['groups'][number]['people'][number]
const everyone = computed(() => props.event.groups.flatMap((g) => g.people))
const hereCount = computed(() => everyone.value.filter((p) => p.here).length)
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const shown = computed(() => {
  const q = find.value.trim().toLowerCase()
  return props.event.groups.map((g) => ({ ...g, list: g.people.filter((p) => (!leaving.value || p.here) && (!q || p.name.toLowerCase().includes(q))) })).filter((g) => g.list.length)
})
const waiting = computed(() => door.waiting.filter((t) => t.eventId === props.event.eventId).length)
function tap(p: Person) {
  const now = new Date().toISOString()
  if (leaving.value) { p.leftAt = p.leftAt ? null : now; tapped({ eventId: props.event.eventId, memberId: p.memberId, name: p.name, here: true, left: !!p.leftAt, at: now }) }
  else { p.here = !p.here; p.arrivedAt = p.here ? now : null; p.leftAt = null; tapped({ eventId: props.event.eventId, memberId: p.memberId, name: p.name, here: p.here, at: now }) }
  find.value = ''
}
</script>

<template>
  <div class="tools">
    <UiSegmented v-if="hereCount" v-model="leaving" label="Arriving or going home" :options="WAYS" />
    <input v-if="search" v-model="find" class="ui-input find" type="search" placeholder="Find a name" aria-label="Find a name" />
  </div>
  <UiNotice v-if="door.unreached && waiting" tone="warn">No signal: {{ waiting }} {{ waiting === 1 ? 'tap is' : 'taps are' }} kept on this phone and will be sent when it returns. Keep this page open.</UiNotice>
  <UiNotice v-if="door.refused" tone="problem">{{ door.refused }}</UiNotice>
  <div v-for="g in shown" :key="g.title" class="group">
    <h3>{{ g.title }} <span class="quiet">{{ leaving ? `${g.people.filter((p) => p.here && p.leftAt).length} of ${g.people.filter((p) => p.here).length} gone home` : `${g.people.filter((p) => p.here).length} of ${g.people.length}` }}</span></h3>
    <div class="names">
      <template v-for="p in g.list" :key="p.memberId">
        <button v-if="!leaving" type="button" class="name" :class="{ here: p.here }" :aria-pressed="p.here" @click="tap(p)">
          <span class="mark" aria-hidden="true">{{ p.here ? '✓' : '' }}</span><span>{{ p.name }}<small v-if="p.arrivedAt"> {{ time(p.arrivedAt) }}</small></span>
        </button>
        <button v-else type="button" class="name" :class="{ gone: p.leftAt }" :aria-pressed="!!p.leftAt" @click="tap(p)">
          <span class="mark" aria-hidden="true">{{ p.leftAt ? '→' : '' }}</span><span>{{ p.name }}<small v-if="p.leftAt"> gone {{ time(p.leftAt) }}</small></span>
        </button>
      </template>
    </div>
  </div>
  <p v-if="!shown.length" class="quiet">{{ find ? 'Nobody by that name.' : leaving ? 'Nobody is signed in.' : 'Nobody on the list.' }}</p>
</template>

<style scoped>
.tools { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); align-items: center; margin-top: var(--space-2); }
.find { flex: 1 1 10rem; max-width: 20rem; }
.group h3 { margin: var(--space-4) 0 var(--space-2); font-size: 1rem; }
.names { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.5rem), 1fr)); gap: var(--space-2); }
.name { display: flex; align-items: center; gap: var(--space-2); min-height: 3rem; padding: var(--space-2) var(--space-3); border: 1px solid var(--line); border-radius: var(--radius); background: var(--page, transparent); color: var(--text); font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
.name .mark { flex: none; display: inline-grid; place-items: center; width: 1.5rem; height: 1.5rem; border: 2px solid var(--line); border-radius: 50%; font-weight: 700; }
.name.here { border-color: var(--ok); background: color-mix(in srgb, var(--ok) 16%, transparent); font-weight: 600; }
.name.here .mark { border-color: var(--ok); background: var(--ok); color: #fff; }
.name small { display: block; font-weight: 400; opacity: 0.8; }
.name.gone { border-color: var(--line); background: color-mix(in srgb, var(--text) 8%, transparent); }
.name.gone .mark { background: var(--text); border-color: var(--text); color: var(--card); }
</style>
