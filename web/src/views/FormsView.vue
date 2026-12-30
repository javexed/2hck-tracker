<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { FORM_STATUS_LABELS, RISK_LABELS, type FormSummary } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'
import { day } from '../lib/dates'
import { UiNotice, UiPageHeading, UiTag } from '../ui'

const session = useSession()
const forms = ref<FormSummary[] | null>(null)
const problem = ref('')
onMounted(async () => {
  try {
    forms.value = await api.forms()
  } catch (e) {
    problem.value = problemText(e)
  }
})
// The commissioner's queue first; past approved forms last, newest first.
const now = Date.now()
const groups = computed(() => {
  const all = forms.value ?? []
  const upcoming = (f: FormSummary) => new Date(f.startsAt).getTime() >= now - 86400000
  return [
    { title: FORM_STATUS_LABELS.submitted, list: all.filter((f) => f.status === 'submitted' && (upcoming(f) || !f.imported)) },
    { title: 'Being prepared', list: all.filter((f) => (f.status === 'draft' || f.status === 'returned') && upcoming(f)) },
    { title: 'Approved, coming up', list: all.filter((f) => f.status === 'approved' && upcoming(f)) },
    { title: 'Past', list: all.filter((f) => !upcoming(f) && (f.status !== 'submitted' || f.imported)).reverse() },
  ].filter((g) => g.list.length)
})
</script>

<template>
  <UiPageHeading title="Forms" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <p v-if="forms && !forms.length" class="quiet">None yet.</p>
  <section v-for="g in groups" :key="g.title" :aria-label="g.title">
    <h2>{{ g.title }} <span class="count">{{ g.list.length }}</span></h2>
    <ul class="events">
      <li v-for="f in g.list" :key="f.eventId">
        <RouterLink :to="`/events/${f.eventId}/form`" class="event-title">{{ f.title }}</RouterLink>
        <UiTag v-if="f.status === 'submitted' && new Date(f.startsAt).getTime() < now" tone="problem">Past due</UiTag>
        <UiTag v-if="f.status === 'returned' || (g.title === 'Past' && f.status !== 'approved')">{{ FORM_STATUS_LABELS[f.status] }}</UiTag>
        <div class="quiet">{{ day(f.startsAt) }}<template v-if="f.risk"> · {{ RISK_LABELS[f.risk] }} risk</template></div>
      </li>
    </ul>
  </section>
</template>
