<script setup lang="ts">
// Which active Scouters are ready to work with youth: registered in MyScouts (when that has been read),
// and holding everything marked "required" on the Qualifications page, in date.
import { computed, onMounted, ref } from 'vue'
import type { Readiness } from 'shared'
import { api, problemText } from '../api'
import { UiEmpty, UiNotice, UiPageHeading, UiTag } from '../ui'

// On the Scouter readiness page it is the first tab, under that page's heading.
defineProps<{ embedded?: boolean }>()
const r = ref<Readiness | null>(null)
const problem = ref('')
onMounted(async () => { try { r.value = await api.readiness() } catch (e) { problem.value = problemText(e) } })
type Person = Readiness['people'][number]
const notReady = computed(() => r.value?.people.filter((p) => !p.ready) ?? [])
const soon = computed(() => r.value?.people.filter((p) => p.ready && p.items.some((i) => i.state === 'soon')) ?? [])
const fine = computed(() => r.value?.people.filter((p) => p.ready && !p.items.some((i) => i.state === 'soon')) ?? [])
const named = (p: Person, state: string) => p.items.map((i, n) => ({ i, t: r.value!.required[n]! })).filter((x) => x.i.state === state)
const label = (t: Readiness['required'][number]) => t.short || t.name
const unregistered = (p: Person) => !!p.registration && !/^active$/i.test(p.registration.status)
</script>

<template>
  <UiPageHeading v-if="!embedded" title="Which Scouters are ready" :back="{ to: '/qualifications', label: 'Scouter readiness' }" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="r">
    <p class="quiet">Every Scouter needs: {{ r.required.length ? r.required.map((t) => t.name).join(', ') : 'nothing is marked as required yet' }}.<template v-if="!embedded"> <RouterLink to="/qualifications">Change what is required, or record a date</RouterLink>.</template></p>
    <UiEmpty v-if="!r.people.length" title="No active Scouters here." />
    <section v-for="g in [{ title: 'Needs attention', tone: 'problem' as const, people: notReady }, { title: 'Ready, with something running out within 60 days', tone: 'warn' as const, people: soon }, { title: 'Ready', tone: 'ok' as const, people: fine }]" :key="g.title" :aria-label="g.title">
      <template v-if="g.people.length">
        <h2>{{ g.title }} <span class="quiet">({{ g.people.length }})</span></h2>
        <div v-for="p in g.people" :key="p.memberId" class="person">
          <div class="who"><RouterLink :to="`/members/${p.memberId}`"><strong>{{ p.name }}</strong></RouterLink><UiTag :tone="g.tone">{{ p.ready ? 'Ready' : 'Not ready' }}</UiTag></div>
          <ul>
            <li v-if="unregistered(p)" class="bad">MyScouts registration is “{{ p.registration!.status || 'not known' }}” (as of {{ p.registration!.seenOn }})</li>
            <li v-if="named(p, 'missing').length" class="bad">Not recorded: {{ named(p, 'missing').map((x) => label(x.t)).join(', ') }}</li>
            <li v-for="x in named(p, 'expired')" :key="x.t.name" class="bad">{{ label(x.t) }} ran out on {{ x.i.expiresOn }}</li>
            <li v-for="x in named(p, 'soon')" :key="x.t.name" class="warn">{{ label(x.t) }} runs out on {{ x.i.expiresOn }}</li>
            <li v-if="!p.registration" class="quiet">Registration not yet read from MyScouts</li>
          </ul>
        </div>
      </template>
    </section>
  </template>
</template>

<style scoped>
.person { border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); padding: var(--space-3) var(--space-4); margin-bottom: var(--space-2); }
.who { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.person ul { margin: var(--space-1) 0 0; padding-left: 1.2rem; }
.person ul:empty { display: none; }
.bad { color: var(--problem); }
.warn { font-weight: 600; }
</style>
