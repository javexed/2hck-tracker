<script setup lang="ts">
// Testing: see the pages as another kind of person. Shown only when the server offers it.
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { Personas } from 'shared'
import { api, VIEW_AS } from '../api'
import { useSession } from '../stores/session'

const session = useSession()
const router = useRouter()
const offer = ref<Personas | null>(null)

async function load() {
  offer.value = await api.viewAs().catch(() => null)
  // A stand-in that is gone (or a switch turned off) goes back to the real person.
  if (!offer.value && localStorage.getItem(VIEW_AS)) {
    localStorage.removeItem(VIEW_AS)
    await session.load()
  }
}
onMounted(load)

const roles = computed(() => (offer.value?.personas ?? []).filter((p) => p.group === 'Roles'))
const groups = computed(() => {
  const map = new Map<string, Personas['personas']>()
  for (const p of offer.value?.personas ?? []) if (p.group !== 'Roles') map.set(p.group, [...(map.get(p.group) ?? []), p])
  return [...map]
})
/** The role being seen: a particular family counts as Parent, a particular youth as Youth. */
const role = computed(() => {
  const key = offer.value?.current
  if (!key) return ''
  if (roles.value.some((r) => r.key === key)) return key
  const kind = key.split(':')[0]
  return roles.value.find((r) => r.key.startsWith(`${kind}:`))?.key ?? ''
})
const person = computed(() => (offer.value?.current && /^(family|youth):/.test(offer.value.current) ? offer.value.current : ''))

async function pick(e: Event) {
  const key = (e.target as HTMLSelectElement).value
  if (key) localStorage.setItem(VIEW_AS, key)
  else localStorage.removeItem(VIEW_AS)
  await session.load()
  await load()
  await router.push('/')
}
</script>

<template>
  <div v-if="offer" class="view-as" :class="{ on: offer.current }" role="group" aria-label="Testing: see the pages as someone else">
    <label>
      <span>Role</span>
      <select :value="role" @change="pick">
        <option value="">Leader, full access (me)</option>
        <option v-for="p in roles" :key="p.key" :value="p.key">{{ p.name }}</option>
      </select>
    </label>
    <label>
      <span>View as</span>
      <select :value="person" @change="pick">
        <option value="">{{ offer.current ? 'Sample for the role' : 'Myself' }}</option>
        <optgroup v-for="[group, list] in groups" :key="group" :label="group">
          <option v-for="p in list" :key="p.key" :value="p.key">{{ p.name }}</option>
        </optgroup>
      </select>
    </label>
  </div>
</template>
