<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { REMINDER_CHOICE_LABELS, SMS_CHOICE_LABELS, type ReminderChoice, type SmsChoice } from 'shared'
import { api, problemText } from '../api'
import { canInstall, install, installed, isApple } from '../lib/install'
import { pushOn, pushSupported, turnPushOff, turnPushOn } from '../lib/push'
import { UiButton, UiCheck, UiInput, UiNotice, UiPageHeading, toast } from '../ui'

const CHOICES = Object.keys(SMS_CHOICE_LABELS) as SmsChoice[]
const email = ref('')
const f = reactive({ sms: 'none' as SmsChoice, phone: '', reminders: 'on' as ReminderChoice, digest: false, quiet: true })
const REMINDERS = Object.keys(REMINDER_CHOICE_LABELS) as ReminderChoice[]
const problem = ref('')
const saved = ref(false)
const loaded = ref(false)
onMounted(async () => {
  try {
    const c = await api.contact()
    email.value = c.email
    Object.assign(f, { sms: c.sms, phone: c.phone, reminders: c.reminders, digest: c.digest, quiet: c.quiet })
    loaded.value = true
    void pushOn().then((on) => { notifying.value = on }).catch(() => {})
  } catch (e) {
    problem.value = problemText(e)
  }
})
async function save() {
  problem.value = ''
  saved.value = false
  try {
    const c = await api.saveContact({ sms: f.sms, phone: f.phone, reminders: f.reminders, digest: f.digest, quiet: f.quiet })
    Object.assign(f, { sms: c.sms, phone: c.phone, reminders: c.reminders, digest: c.digest, quiet: c.quiet })
    saved.value = true
  } catch (e) {
    problem.value = problemText(e)
  }
}

// Notifications on this device.
const canNotify = pushSupported()
const notifying = ref(false)
const pushBusy = ref(false)
const pushProblem = ref('')
async function push(what: 'on' | 'off' | 'test') {
  pushBusy.value = true; pushProblem.value = ''
  try {
    if (what === 'on') { await turnPushOn((await api.push()).key); notifying.value = true; toast('Notifications are on for this device.') }
    else if (what === 'off') { await turnPushOff(); notifying.value = false; toast('Notifications are off for this device.') }
    else { await api.pushTest(); toast('Sent. It should appear in a moment.') }
  } catch (e) { pushProblem.value = e instanceof Error && !('status' in e) ? e.message : problemText(e) }
  pushBusy.value = false
}
</script>

<template>
  <form v-if="loaded" class="form" @submit.prevent="save">
    <UiPageHeading title="How to reach me" />
    <p>Messages from your Scouters go to <strong>{{ email }}</strong>.</p>
    <fieldset>
      <legend>Text messages</legend>
      <label v-for="c in CHOICES" :key="c" class="ui-check"><input v-model="f.sms" type="radio" name="sms" :value="c" /><span>{{ SMS_CHOICE_LABELS[c] }}</span></label>
      <UiInput v-if="f.sms !== 'none'" v-model="f.phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="905-555-0123" required maxlength="30" label="Mobile number" />
      <p v-if="f.sms !== 'none'" class="quiet small">By choosing texts you agree to get them from your Scouters at this number. Change this to “Email only” at any time to stop them.</p>
    </fieldset>
    <fieldset>
      <legend>Reminders about events</legend>
      <p class="quiet small">The tracker can remind you the day before an event you are going to, and ask again when you have not answered.</p>
      <label v-for="c in REMINDERS" :key="c" class="ui-check"><input v-model="f.reminders" type="radio" name="reminders" :value="c" /><span>{{ REMINDER_CHOICE_LABELS[c] }}</span></label>
    </fieldset>
    <fieldset>
      <legend>Fewer interruptions</legend>
      <UiCheck v-model="f.quiet">Quiet hours: texts and notifications sent after 9 p.m. wait until 7 a.m.</UiCheck>
      <UiCheck v-model="f.digest">One email a day, at 5 p.m., in place of one for each message</UiCheck>
      <p class="quiet small">Urgent messages always come at once.</p>
    </fieldset>
    <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
    <div class="row">
      <UiButton type="submit">Save</UiButton>
      <span v-if="saved" class="quiet" role="status">Saved.</span>
    </div>
  </form>
  <section v-if="loaded" class="form device" aria-label="This device">
    <h2>This device</h2>
    <template v-if="canNotify">
      <p v-if="notifying">Notifications are on for this device.</p>
      <p v-else class="quiet">Get a notification here when your Scouters send a message.</p>
      <UiNotice v-if="pushProblem" tone="problem">{{ pushProblem }}</UiNotice>
      <div class="row">
        <UiButton v-if="!notifying" :busy="pushBusy" @click="push('on')">Turn on notifications</UiButton>
        <template v-else>
          <UiButton variant="soft" :busy="pushBusy" @click="push('test')">Send a test</UiButton>
          <UiButton variant="link" :disabled="pushBusy" @click="push('off')">Turn off</UiButton>
        </template>
      </div>
    </template>
    <p v-else-if="isApple && !installed" class="quiet">For notifications on an iPhone or iPad, first add the tracker to your Home Screen: tap Share, then “Add to Home Screen”. Open it from there and come back to this page.</p>
    <p v-else class="quiet">This browser cannot show notifications.</p>
    <div v-if="canInstall" class="row"><UiButton variant="soft" @click="install()">Install the tracker as an app</UiButton></div>
    <p v-else-if="installed" class="quiet small">Installed as an app on this device.</p>
  </section>
  <UiNotice v-else-if="problem" tone="problem">{{ problem }}</UiNotice>
</template>

<style scoped>
.device { margin-top: var(--space-6); }
</style>
