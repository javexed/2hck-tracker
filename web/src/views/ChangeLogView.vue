<script setup lang="ts">
// The change log: who did what, when. Newest first, a hundred at a time.
import { onMounted, ref } from 'vue'
import type { ChangeLog } from 'shared'
import { api, problemText } from '../api'
import { UiButton, UiCheck, UiEmpty, UiInput, UiNotice, UiPageHeading } from '../ui'

type Entry = ChangeLog['entries'][number]
const entries = ref<Entry[]>([])
const more = ref(false)
const q = ref('')
const views = ref(false)
const busy = ref(false)
const loaded = ref(false)
const problem = ref('')
async function load(reset: boolean) {
  busy.value = true; problem.value = ''
  try {
    const page = await api.changeLog({ q: q.value.trim(), views: views.value, before: reset ? undefined : entries.value.at(-1)?.id })
    entries.value = reset ? page.entries : [...entries.value, ...page.entries]
    more.value = page.more
    loaded.value = true
  } catch (e) { problem.value = problemText(e) }
  busy.value = false
}
onMounted(() => load(true))
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })
const say = (action: string) => action[0]!.toUpperCase() + action.slice(1)
</script>

<template>
  <UiPageHeading title="Change log" />
  <form class="form row no-print" @submit.prevent="load(true)">
    <UiInput v-model="q" label="Find" placeholder="A person or an action" :required="false" maxlength="80" />
    <UiCheck v-model="views" @update:model-value="load(true)">Also show when private details were looked at</UiCheck>
    <UiButton type="submit" variant="soft" :busy="busy">Find</UiButton>
  </form>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <UiEmpty v-if="loaded && !entries.length" title="Nothing found" />
  <ul v-else class="log">
    <li v-for="e in entries" :key="e.id">
      <div><strong>{{ say(e.action) }}</strong><template v-if="e.about"> · {{ e.about }}</template></div>
      <div class="quiet small">{{ e.who }} · {{ when(e.at) }}<template v-if="e.detail"> · {{ e.detail }}</template></div>
    </li>
  </ul>
  <div v-if="more" class="row no-print"><UiButton variant="soft" :busy="busy" @click="load(false)">Show older</UiButton></div>
</template>

<style scoped>
.log { list-style: none; padding: 0; margin: var(--space-4) 0; }
.log li { padding: var(--space-2) 0; border-top: 1px solid var(--line); }
.log .small { overflow-wrap: anywhere; }
</style>
