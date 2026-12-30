<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { CONSENT_STATEMENTS, type ConsentView, type EventDetail } from 'shared'
import { api, problemText } from '../api'
import { day, when } from '../lib/dates'
import { useSession } from '../stores/session'
import { UiButton, UiInput, UiNotice, UiPageHeading, UiTextarea } from '../ui'

const props = defineProps<{ id: number; memberId: number }>()
const session = useSession()
const view = ref<ConsentView | null>(null)
const event = ref<EventDetail | null>(null)
const problem = ref('')
const busy = ref(false)
const done = ref(false)
const f = ref({ medical: '', emergencyName: '', emergencyPhone: '', youthPhone: '', address: '', agreed: [] as string[], signerName: '' })

onMounted(async () => {
  try {
    ;[view.value, event.value] = await Promise.all([api.consent(props.id, props.memberId), api.event(props.id)])
    f.value = { ...view.value.details, agreed: [], signerName: view.value.signed ? '' : (session.me?.name ?? '') }
  } catch (e) {
    problem.value = problemText(e)
  }
})

async function sign() {
  busy.value = true
  problem.value = ''
  try {
    await api.signConsent(props.id, props.memberId, f.value)
    view.value = await api.consent(props.id, props.memberId)
    done.value = true
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = false
}
</script>

<template>
  <RouterLink :to="`/events/${id}`" class="ui-back">← {{ event?.title ?? 'Event' }}</RouterLink>
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <template v-if="view && event">
    <UiPageHeading title="Consent form" />
    <p class="quiet">{{ view.member.firstName }} {{ view.member.lastName }} · {{ event.title }} · {{ when(event.startsAt, event.endsAt, event.allDay) }}<template v-if="event.location"> · {{ event.location }}</template></p>
    <p v-if="view.signed" role="status">Signed {{ day(view.signed.at) }} by {{ view.signed.by }}.</p>

    <form v-if="view.may.sign && !done" class="form" @submit.prevent="sign">
      <UiTextarea v-model="f.medical" :rows="4" maxlength="4000" label="Medical notes, allergies, medication" :required="false" />
      <div class="row">
        <UiInput v-model="f.emergencyName" maxlength="200" label="Emergency contact during the event" :required="false" />
        <UiInput v-model="f.emergencyPhone" type="tel" maxlength="60" label="Their phone" :required="false" />
      </div>
      <div class="row">
        <UiInput v-model="f.youthPhone" type="tel" maxlength="60" :label="`${view.member.firstName}'s phone`" :required="false" />
        <UiInput v-model="f.address" maxlength="400" label="Address" :required="false" />
      </div>
      <fieldset class="checklist">
        <label v-for="[key, text] in CONSENT_STATEMENTS" :key="key" class="ui-check"><input v-model="f.agreed" type="checkbox" :value="key" /><span>{{ text }}</span></label>
      </fieldset>
      <div class="row">
        <UiInput v-model="f.signerName" required maxlength="200" label="Your name, as your signature" />
      </div>
      <div class="row"><UiButton type="submit" :disabled="busy">{{ view.signed ? 'Sign again' : 'Sign' }}</UiButton></div>
    </form>

    <dl v-else class="facts">
      <dt>Medical</dt><dd class="pre">{{ view.details.medical || '—' }}</dd>
      <dt>Emergency contact</dt><dd>{{ [view.details.emergencyName, view.details.emergencyPhone].filter(Boolean).join(', ') || '—' }}</dd>
      <template v-if="view.details.youthPhone"><dt>{{ view.member.firstName }}'s phone</dt><dd>{{ view.details.youthPhone }}</dd></template>
      <template v-if="view.details.address"><dt>Address</dt><dd>{{ view.details.address }}</dd></template>
    </dl>
  </template>
</template>
