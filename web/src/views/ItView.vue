<script setup lang="ts">
// IT: how email and texts leave the tracker, and who really receives them.
// One provider for both (Amazon, or Twilio with SendGrid for email), then a section for each channel.
import { computed, onMounted, reactive, ref } from 'vue'
import type { SendingAudience, SendingInput, SendingResult, SendingSetup } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'
import ItDocuments from '../components/ItDocuments.vue'

const session = useSession()
const setup = ref<SendingSetup | null>(null)
const problem = ref('')
const busy = ref('')
const saved = ref(false)
const f = reactive<SendingInput>({
  provider: 'amazon',
  amazon: { accessKeyId: '', secret: '', region: '', smsFrom: '', smsIn: '' },
  twilio: { accountSid: '', apiKeySid: '', secret: '', from: '' },
  sendgridSecret: '',
  email: { audience: 'off', fromEmail: '', fromName: '', replyTo: '', pilot: [] },
  sms: { audience: 'off', pilot: [] },
})
const add = reactive({ email: '', sms: '' })
const said = reactive<Record<string, SendingResult | null>>({ provider: null, sms: null, email: null })
const tryTo = reactive({ sms: '', email: '' })
const AUDIENCES: [SendingAudience, string][] = [['off', 'Off'], ['pilot', 'Pilot list'], ['everyone', 'Everyone']]

function take(s: SendingSetup) {
  setup.value = s
  const sender = s.provider === 'amazon' && s.amazon.fromEmail ? s.amazon : s.sendgrid.fromEmail ? s.sendgrid : s.amazon
  Object.assign(f, {
    provider: s.provider,
    amazon: { accessKeyId: s.amazon.accessKeyId, secret: '', region: s.amazon.region, smsFrom: s.amazon.smsFrom, smsIn: s.amazon.smsIn },
    twilio: { accountSid: s.twilio.accountSid, apiKeySid: s.twilio.apiKeySid, secret: '', from: s.twilio.from },
    sendgridSecret: '',
    email: { audience: s.email.audience, fromEmail: sender.fromEmail, fromName: sender.fromName, replyTo: sender.replyTo, pilot: [...s.email.pilot] },
    sms: { audience: s.sms.audience, pilot: [...s.sms.pilot] },
  })
}
async function run(what: string, action: () => Promise<void>) {
  busy.value = what
  problem.value = ''
  saved.value = false
  try {
    await action()
  } catch (e) {
    problem.value = problemText(e)
  }
  busy.value = ''
}
onMounted(() => run('load', async () => {
  take(await api.sendingSetup())
  tryTo.email = session.me?.email ?? ''
}))
const amazon = computed(() => f.provider === 'amazon')
const hasSecret = computed(() => !!setup.value && (amazon.value ? setup.value.amazon.hasSecret : setup.value.twilio.hasSecret || setup.value.sendgrid.hasSecret))
// Saving also asks the provider whether the details work.
const save = () => run('save', async () => {
  for (const c of ['email', 'sms'] as const) addTo(c)
  take(await api.saveSending({ ...f, amazon: { ...f.amazon }, twilio: { ...f.twilio }, email: { ...f.email }, sms: { ...f.sms } }))
  saved.value = true
  const s = setup.value!
  if (amazon.value) said.provider = s.amazon.hasSecret ? await api.checkSending('amazon') : null
  else {
    const parts = [s.twilio.hasSecret ? await api.checkSending('twilio') : null, s.sendgrid.hasSecret ? await api.checkSending('sendgrid') : null].filter((x): x is SendingResult => !!x)
    said.provider = parts.length ? { ok: parts.every((p) => p.ok), detail: parts.map((p) => p.detail).join(' ') } : null
  }
})
function addTo(channel: 'email' | 'sms') {
  const v = add[channel].trim()
  if (v && !f[channel].pilot.includes(v)) f[channel].pilot.push(v)
  add[channel] = ''
}
const tryOne = (channel: 'sms' | 'email') => run(channel, async () => { said[channel] = await api.trySending({ channel, to: tryTo[channel] }) })
const retry = () => run('retry', async () => take(await api.retrySending()))
const release = () => run('release', async () => take(await api.releaseSending()))
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })
const NAMES: Record<string, string> = { twilio: 'Twilio', sendgrid: 'SendGrid', amazon: 'Amazon', '': '' }
const state = (channel: 'email' | 'sms') => {
  const s = setup.value!
  if (s[channel].audience === 'off' || !s.via[channel]) return 'Off'
  return `${s[channel].audience === 'pilot' ? `Pilot: ${s[channel].pilot.length}` : 'Everyone'} · ${NAMES[s.via[channel]]}`
}
</script>

<template>
  <h1>IT setup</h1>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <form v-if="setup" class="form" @submit.prevent="save">
    <p v-if="setup.test" class="notice">This copy of the tracker is in test mode: it never sends anything, whatever is saved here.</p>

    <section class="it-card" aria-label="Provider">
      <h2>Provider</h2>
      <div class="segmented" role="radiogroup" aria-label="Provider">
        <label :class="{ on: amazon }"><input v-model="f.provider" type="radio" value="amazon" />Amazon</label>
        <label :class="{ on: !amazon }"><input v-model="f.provider" type="radio" value="twilio" />Twilio</label>
      </div>
      <template v-if="amazon">
        <label>Access key ID<input v-model="f.amazon.accessKeyId" autocomplete="off" spellcheck="false" maxlength="60" /></label>
        <label>Secret access key<input v-model="f.amazon.secret" type="password" autocomplete="new-password" maxlength="200" :placeholder="setup.amazon.hasSecret ? 'Saved' : ''" /></label>
        <label>Region<input v-model="f.amazon.region" placeholder="us-east-2" autocomplete="off" spellcheck="false" maxlength="30" /></label>
      </template>
      <template v-else>
        <label>Twilio Account SID<input v-model="f.twilio.accountSid" placeholder="AC…" autocomplete="off" spellcheck="false" maxlength="60" /></label>
        <label>Twilio API key SID<input v-model="f.twilio.apiKeySid" placeholder="SK… (optional)" autocomplete="off" spellcheck="false" maxlength="60" /></label>
        <label>{{ f.twilio.apiKeySid ? 'Twilio API key secret' : 'Twilio Auth Token' }}<input v-model="f.twilio.secret" type="password" autocomplete="new-password" maxlength="200" :placeholder="setup.twilio.hasSecret ? 'Saved' : ''" /></label>
        <label>SendGrid API key<input v-model="f.sendgridSecret" type="password" autocomplete="new-password" maxlength="200" :placeholder="setup.sendgrid.hasSecret ? 'Saved' : 'SG.…'" /></label>
      </template>
      <p v-if="said.provider" :class="said.provider.ok ? 'good' : 'problem'" role="status">{{ said.provider.detail }}</p>
    </section>

    <section class="it-card" aria-label="Email">
      <h2>Email <span v-if="!setup.test" class="tag" :class="{ on: state('email') !== 'Off' }">{{ state('email') }}</span></h2>
      <label>Send from<input v-model="f.email.fromEmail" type="email" autocomplete="off" maxlength="200" /></label>
      <label>Shown as<input v-model="f.email.fromName" maxlength="100" /></label>
      <label>Replies go to<input v-model="f.email.replyTo" type="email" autocomplete="off" maxlength="200" /></label>
      <div class="segmented" role="radiogroup" aria-label="Who receives email">
        <label v-for="[v, label] in AUDIENCES" :key="v" :class="{ on: f.email.audience === v }"><input v-model="f.email.audience" type="radio" :value="v" />{{ label }}</label>
      </div>
      <div v-if="f.email.audience === 'pilot'" class="pilot">
        <ul class="plain">
          <li v-for="(p, i) in f.email.pilot" :key="p">{{ p }} <button type="button" class="link" :aria-label="`Remove ${p}`" @click="f.email.pilot.splice(i, 1)">Remove</button></li>
        </ul>
        <div class="row">
          <label class="grow">Add to the pilot list<input v-model="add.email" type="email" maxlength="200" @keydown.enter.prevent="addTo('email')" /></label>
          <button type="button" class="soft" :disabled="!add.email.trim()" @click="addTo('email')">Add</button>
        </div>
      </div>
      <div v-if="!setup.test && hasSecret" class="row try">
        <label class="grow">Send one test email to<input v-model="tryTo.email" type="email" maxlength="200" /></label>
        <button type="button" class="soft" :disabled="!!busy || !tryTo.email" @click="tryOne('email')">{{ busy === 'email' ? 'Sending…' : 'Send test' }}</button>
      </div>
      <p v-if="said.email" :class="said.email.ok ? 'good' : 'problem'" role="status">{{ said.email.detail }}</p>
    </section>

    <section class="it-card" aria-label="Text messages">
      <h2>Text messages <span v-if="!setup.test" class="tag" :class="{ on: state('sms') !== 'Off' }">{{ state('sms') }}</span></h2>
      <label v-if="amazon">Send from<input v-model="f.amazon.smsFrom" placeholder="905-555-0123" autocomplete="off" maxlength="200" /></label>
      <label v-else>Send from<input v-model="f.twilio.from" placeholder="905-555-0123 or MG…" autocomplete="off" maxlength="60" /></label>
      <label v-if="amazon">Replies queue<input v-model="f.amazon.smsIn" placeholder="https://sqs…" autocomplete="off" maxlength="300" /></label>
      <div class="segmented" role="radiogroup" aria-label="Who receives texts">
        <label v-for="[v, label] in AUDIENCES" :key="v" :class="{ on: f.sms.audience === v }"><input v-model="f.sms.audience" type="radio" :value="v" />{{ label }}</label>
      </div>
      <div v-if="f.sms.audience === 'pilot'" class="pilot">
        <ul class="plain">
          <li v-for="(p, i) in f.sms.pilot" :key="p">{{ p }} <button type="button" class="link" :aria-label="`Remove ${p}`" @click="f.sms.pilot.splice(i, 1)">Remove</button></li>
        </ul>
        <div class="row">
          <label class="grow">Add to the pilot list<input v-model="add.sms" type="tel" placeholder="905-555-0123" maxlength="40" @keydown.enter.prevent="addTo('sms')" /></label>
          <button type="button" class="soft" :disabled="!add.sms.trim()" @click="addTo('sms')">Add</button>
        </div>
      </div>
      <div v-if="!setup.test && hasSecret" class="row try">
        <label class="grow">Send one test text to<input v-model="tryTo.sms" type="tel" placeholder="905-555-0123" maxlength="30" /></label>
        <button type="button" class="soft" :disabled="!!busy || !tryTo.sms" @click="tryOne('sms')">{{ busy === 'sms' ? 'Sending…' : 'Send test' }}</button>
      </div>
      <p v-if="said.sms" :class="said.sms.ok ? 'good' : 'problem'" role="status">{{ said.sms.detail }}</p>
    </section>

    <div class="row">
      <button type="submit" :disabled="!!busy">{{ busy === 'save' ? 'Saving…' : 'Save and check' }}</button>
      <span v-if="saved" class="good" role="status">Saved.</span>
    </div>

    <section class="it-card" aria-label="Sending now">
      <h2>Sending now</h2>
      <p>{{ setup.waiting ? `${setup.waiting} waiting to go.` : 'Nothing is waiting to go.' }}</p>
      <div v-if="setup.held" class="row">
        <span>{{ setup.held }} held for the pilot this week.</span>
        <button type="button" class="soft" :disabled="!!busy" @click="release">Send them now</button>
      </div>
      <template v-if="setup.failures.length">
        <h3>Could not be sent</h3>
        <ul class="plain">
          <li v-for="(x, i) in setup.failures" :key="i"><strong>{{ x.channel === 'sms' ? 'Text' : 'Email' }}</strong> for {{ x.to }}, {{ when(x.at) }}<div class="quiet small">{{ x.error }}</div></li>
        </ul>
        <button type="button" class="soft" :disabled="!!busy" @click="retry">Try these again</button>
      </template>
    </section>
  </form>
  <ItDocuments v-if="setup" />
</template>
