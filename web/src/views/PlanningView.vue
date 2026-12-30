<script setup lang="ts">
// Planning tools: the section's task board, the group's activity ideas, and campfire programmes.
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Planning } from 'shared'
import { api, problemText } from '../api'
import PlanTasks from '../components/PlanTasks.vue'
import PlanIdeas from '../components/PlanIdeas.vue'
import PlanCampfires from '../components/PlanCampfires.vue'
import { useSession } from '../stores/session'
import { UiNotice, UiPageHeading, UiTabs } from '../ui'

const session = useSession()
const route = useRoute()
const router = useRouter()
const plan = ref<Planning | null>(null)
const problem = ref('')
type Tab = 'tasks' | 'ideas' | 'campfires'
const tab = ref<Tab>(['tasks', 'ideas', 'campfires'].includes(String(route.query.show)) ? (route.query.show as Tab) : 'tasks')
watch(tab, (t) => void router.replace({ query: t === 'tasks' ? {} : { show: t } }))
const tabs = computed(() => [
  { id: 'tasks' as const, label: 'Tasks', count: plan.value?.tasks.filter((t) => t.status !== 'done').length },
  { id: 'ideas' as const, label: 'Activity ideas' },
  { id: 'campfires' as const, label: 'Campfires' },
])
onMounted(async () => { try { plan.value = await api.planning() } catch (e) { problem.value = problemText(e) } })
</script>

<template>
  <UiPageHeading :title="`Planning${session.inSection}`" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <UiTabs v-if="plan" v-model="tab" label="Planning tools" :tabs="tabs">
    <template #tasks><PlanTasks :plan="plan" @update="plan = $event" /></template>
    <template #ideas><PlanIdeas :plan="plan" @update="plan = $event" /></template>
    <template #campfires><PlanCampfires :plan="plan" @update="plan = $event" /></template>
  </UiTabs>
</template>
