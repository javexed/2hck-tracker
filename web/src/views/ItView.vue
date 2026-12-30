<script setup lang="ts">
// IT: how email and texts leave the tracker, and who really receives them.
// One provider for both (Amazon, or Twilio with SendGrid for email), then a section for each channel.
import { computed, onMounted, reactive, ref } from 'vue'
import { PERMISSION_LABELS, SCOUTER_CHOICES } from 'shared'
import ItPayments from '../components/ItPayments.vue'
import type { ReceiptReading, SendingAudience, SendingInput, SendingResult, SendingSetup } from 'shared'
import { api, problemText } from '../api'
import { useSession } from '../stores/session'
import ItDocuments from '../components/ItDocuments.vue'
import { UiButton, UiCheck, UiInput, UiNotice, UiPageHeading, UiSegmented, UiTag, ask, toast } from '../ui'
import { saveBlob } from '../lib/download'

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
  toast('Saved.')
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
// Bringing records in: each import has a page of its own, when this server has it switched on.
const imports = ref<{ key: string; to: string; name: string; what: string; last: string | null; toDecide: number; daily?: 'on' | 'stopped' }[]>([])
onMounted(async () => {
  const [st, ms, sum] = await Promise.all([api.importState().catch(() => null), api.myScoutsState().catch(() => null), api.importsSummary().catch(() => null)])
  imports.value = [
    ...(st?.enabled ? [{ key: 'st', to: '/it/import', name: 'ScoutsTracker', what: 'Members, badges, events and files, one section at a time.', last: sum?.scoutsTrackerLoadedAt ?? null, toDecide: 0 }] : []),
    ...(ms?.enabled ? [{ key: 'ms', to: '/it/myscouts', name: 'MyScouts', what: 'Membership numbers, registration and Scouter training.', last: sum?.myScoutsLoadedAt ?? null, toDecide: sum?.toDecide ?? 0, daily: ms.saved.some((l) => l.paused || l.lastOk === false) ? 'stopped' as const : ms.saved.length ? 'on' as const : undefined }] : []),
  ]
})
const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { dateStyle: 'medium' })
const AUDIENCE_OPTIONS = AUDIENCES.map(([value, label]) => ({ value, label }))
const PROVIDERS = [{ value: 'amazon' as const, label: 'Amazon' }, { value: 'twilio' as const, label: 'Twilio' }]
const exporting = ref(false)
// What a Scouter (a leader who is not a Senior Scouter) may do.
const scouter = ref<string[] | null>(null)
onMounted(async () => { scouter.value = (await api.scouterLevel().catch(() => null))?.permissions ?? null })
async function setScouter(p: string, on: boolean) {
  const next = on ? [...scouter.value!, p] : scouter.value!.filter((x) => x !== p)
  try { scouter.value = (await api.setScouterLevel(next)).permissions; toast('Saved.') } catch { toast('That did not save.') }
}
const receipts = ref<ReceiptReading | null>(null)
onMounted(async () => { receipts.value = await api.receiptReading().catch(() => null) })
async function setReceipts(on: boolean) { try { receipts.value = await api.setReceiptReading(on); toast(on ? 'Receipts will be read.' : 'Receipts will not be read.') } catch { toast('That did not save.') } }
async function exportAll() {
  const priv = session.may('private')
  if (!(await ask({ title: 'Download every record?', body: priv ? 'The file will hold health and contact details of youth and their families. Keep it somewhere safe, and delete it when you are done.' : 'Health and contact details are left out, because you do not see them. The file still names every member: keep it somewhere safe.', yes: 'Download' }))) return
  exporting.value = true
  try { saveBlob(await api.file('it/export.zip'), `tracker-export-${new Date().toISOString().slice(0, 10)}.zip`) } catch (e) { problem.value = problemText(e) }
  exporting.value = false
}
</script>

<template>
  <UiPageHeading title="IT setup" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>

  <section v-if="imports.length" class="panel" aria-label="Bring records in">
    <h2>Bring records in</h2>
    <div v-for="i in imports" :key="i.key" class="import-row">
      <div class="about">
        <strong>{{ i.name }}</strong>
        <div class="quiet">{{ i.what }}</div>
        <div class="status"><UiTag v-if="i.daily === 'stopped'" tone="problem">Daily update needs a look</UiTag><UiTag v-else-if="i.daily" tone="ok">Updates daily</UiTag><UiTag v-if="i.toDecide" tone="warn">{{ i.toDecide }} to decide</UiTag><span class="quiet">{{ i.last ? `Last loaded ${day(i.last)}` : 'Not loaded yet' }}</span></div>
      </div>
      <UiButton variant="soft" :to="i.to" :aria-label="`Import from ${i.name}`">Import</UiButton>
    </div>
  </section>

  <section class="panel" aria-label="Take records out">
    <h2>Take records out</h2>
    <div class="import-row">
      <div class="about">
        <strong>Whole-group export</strong>
        <div class="quiet">Every record as spreadsheet files (CSV) in one ZIP: members, events, attendance, badges, money and the rest. Pictures, uploaded files and passwords are left out.</div>
      </div>
      <UiButton variant="soft" :busy="exporting" @click="exportAll">Download</UiButton>
    </div>
  </section>

  <ItPayments />

  <section v-if="scouter" class="panel" aria-label="Scouters">
    <div class="panel-head"><h2>Scouters</h2></div>
    <p class="quiet small">A Senior Scouter may do all of these. A Scouter sees the roster, takes attendance, arranges patrols, answers families, and may:</p>
    <UiCheck v-for="p in SCOUTER_CHOICES" :key="p" :model-value="scouter.includes(p)" @update:model-value="setScouter(p, !!$event)">{{ PERMISSION_LABELS[p] }}</UiCheck>
  </section>

  <section v-if="receipts?.available" class="panel" aria-label="Receipts">
    <div class="panel-head"><h2>Receipts</h2><UiTag :tone="receipts.on ? 'ok' : 'neutral'">{{ receipts.on ? 'On' : 'Off' }}</UiTag></div>
    <UiCheck :model-value="receipts.on" @update:model-value="setReceipts(!!$event)">Read the amount, date and shop from a receipt's photo</UiCheck>
    <p class="quiet small">The photo is read on the tracker's own server. What is read is a suggestion for the person to check.</p>
  </section>

  <form v-if="setup" @submit.prevent="save">
    <UiNotice v-if="setup.test" tone="info">This copy of the tracker is in test mode: it never sends anything, whatever is saved here.</UiNotice>

    <section class="panel" aria-label="Provider">
      <h2>Provider</h2>
      <UiSegmented v-model="f.provider" :options="PROVIDERS" label="Provider" />
      <template v-if="amazon">
        <UiInput v-model="f.amazon.accessKeyId" label="Access key ID" :required="false" autocomplete="off" spellcheck="false" maxlength="60" />
        <UiInput v-model="f.amazon.secret" label="Secret access key" type="password" :required="false" autocomplete="new-password" maxlength="200" :placeholder="setup.amazon.hasSecret ? 'Saved' : ''" />
        <UiInput v-model="f.amazon.region" label="Region" :required="false" placeholder="us-east-2" autocomplete="off" spellcheck="false" maxlength="30" />
      </template>
      <template v-else>
        <UiInput v-model="f.twilio.accountSid" label="Twilio Account SID" :required="false" placeholder="AC…" autocomplete="off" spellcheck="false" maxlength="60" />
        <UiInput v-model="f.twilio.apiKeySid" label="Twilio API key SID" :required="false" placeholder="SK… (optional)" autocomplete="off" spellcheck="false" maxlength="60" />
        <UiInput v-model="f.twilio.secret" :label="f.twilio.apiKeySid ? 'Twilio API key secret' : 'Twilio Auth Token'" type="password" :required="false" autocomplete="new-password" maxlength="200" :placeholder="setup.twilio.hasSecret ? 'Saved' : ''" />
        <UiInput v-model="f.sendgridSecret" label="SendGrid API key" type="password" :required="false" autocomplete="new-password" maxlength="200" :placeholder="setup.sendgrid.hasSecret ? 'Saved' : 'SG.…'" />
      </template>
      <UiNotice v-if="said.provider" :tone="said.provider.ok ? 'ok' : 'problem'">{{ said.provider.detail }}</UiNotice>
    </section>

    <section class="panel" aria-label="Email">
      <div class="panel-head"><h2>Email</h2><UiTag v-if="!setup.test" :tone="state('email') !== 'Off' ? 'ok' : 'neutral'">{{ state('email') }}</UiTag></div>
      <UiInput v-model="f.email.fromEmail" label="Send from" type="email" :required="false" autocomplete="off" maxlength="200" />
      <UiInput v-model="f.email.fromName" label="Shown as" :required="false" maxlength="100" />
      <UiInput v-model="f.email.replyTo" label="Replies go to" type="email" :required="false" autocomplete="off" maxlength="200" />
      <UiSegmented v-model="f.email.audience" :options="AUDIENCE_OPTIONS" label="Who receives email" />
      <div v-if="f.email.audience === 'pilot'" class="pilot">
        <ul class="people">
          <li v-for="(p, i) in f.email.pilot" :key="p"><span>{{ p }}</span><UiButton variant="link" :aria-label="`Remove ${p}`" @click="f.email.pilot.splice(i, 1)">Remove</UiButton></li>
        </ul>
        <div class="with-button">
          <UiInput v-model="add.email" label="Add to the pilot list" type="email" :required="false" maxlength="200" @keydown.enter.prevent="addTo('email')" />
          <UiButton variant="soft" :disabled="!add.email.trim()" @click="addTo('email')">Add</UiButton>
        </div>
      </div>
      <div v-if="!setup.test && hasSecret" class="with-button">
        <UiInput v-model="tryTo.email" label="Send one test email to" type="email" :required="false" maxlength="200" />
        <UiButton variant="soft" :busy="busy === 'email'" :disabled="!!busy || !tryTo.email" @click="tryOne('email')">Send test</UiButton>
      </div>
      <UiNotice v-if="said.email" :tone="said.email.ok ? 'ok' : 'problem'">{{ said.email.detail }}</UiNotice>
    </section>

    <section class="panel" aria-label="Text messages">
      <div class="panel-head"><h2>Text messages</h2><UiTag v-if="!setup.test" :tone="state('sms') !== 'Off' ? 'ok' : 'neutral'">{{ state('sms') }}</UiTag></div>
      <UiInput v-if="amazon" v-model="f.amazon.smsFrom" label="Send from" :required="false" placeholder="905-555-0123" autocomplete="off" maxlength="200" />
      <UiInput v-else v-model="f.twilio.from" label="Send from" :required="false" placeholder="905-555-0123 or MG…" autocomplete="off" maxlength="60" />
      <UiInput v-if="amazon" v-model="f.amazon.smsIn" label="Replies queue" :required="false" placeholder="https://sqs…" autocomplete="off" maxlength="300" />
      <UiSegmented v-model="f.sms.audience" :options="AUDIENCE_OPTIONS" label="Who receives texts" />
      <div v-if="f.sms.audience === 'pilot'" class="pilot">
        <ul class="people">
          <li v-for="(p, i) in f.sms.pilot" :key="p"><span>{{ p }}</span><UiButton variant="link" :aria-label="`Remove ${p}`" @click="f.sms.pilot.splice(i, 1)">Remove</UiButton></li>
        </ul>
        <div class="with-button">
          <UiInput v-model="add.sms" label="Add to the pilot list" type="tel" :required="false" placeholder="905-555-0123" maxlength="40" @keydown.enter.prevent="addTo('sms')" />
          <UiButton variant="soft" :disabled="!add.sms.trim()" @click="addTo('sms')">Add</UiButton>
        </div>
      </div>
      <div v-if="!setup.test && hasSecret" class="with-button">
        <UiInput v-model="tryTo.sms" label="Send one test text to" type="tel" :required="false" placeholder="905-555-0123" maxlength="30" />
        <UiButton variant="soft" :busy="busy === 'sms'" :disabled="!!busy || !tryTo.sms" @click="tryOne('sms')">Send test</UiButton>
      </div>
      <UiNotice v-if="said.sms" :tone="said.sms.ok ? 'ok' : 'problem'">{{ said.sms.detail }}</UiNotice>
    </section>

    <div class="save"><UiButton type="submit" :busy="busy === 'save'" :disabled="!!busy">Save and check</UiButton><span v-if="saved" class="quiet" role="status">Saved.</span></div>

    <section class="panel" aria-label="Sending now">
      <h2>Sending now</h2>
      <p>{{ setup.waiting ? `${setup.waiting} waiting to go.` : 'Nothing is waiting to go.' }}</p>
      <div v-if="setup.held" class="held">
        <span>{{ setup.held }} held for the pilot this week.</span>
        <UiButton variant="soft" :disabled="!!busy" @click="release">Send them now</UiButton>
      </div>
      <template v-if="setup.failures.length">
        <h3>Could not be sent</h3>
        <ul class="people failures">
          <li v-for="(x, i) in setup.failures" :key="i"><div><strong>{{ x.channel === 'sms' ? 'Text' : 'Email' }}</strong> for {{ x.to }}, {{ when(x.at) }}<div class="quiet small">{{ x.error }}</div></div></li>
        </ul>
        <UiButton variant="soft" :disabled="!!busy" @click="retry">Try these again</UiButton>
      </template>
    </section>
  </form>
  <ItDocuments v-if="setup" />
</template>

<style scoped>
.panel { max-width: 40rem; margin: var(--space-4) 0; padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); }
.panel h2 { margin: 0 0 var(--space-2); }
form > .ui-notice { max-width: 40rem; }
.panel-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.import-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) 0; border-top: 1px solid var(--line); }
.import-row:last-child { padding-bottom: 0; }
.about { min-width: 0; }
.status { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-top: var(--space-1); font-size: var(--text-small); }
.with-button { display: flex; align-items: end; gap: var(--space-3); }
.with-button > :first-child { flex: 1; min-width: 0; }
.with-button > .ui-button { margin-bottom: var(--space-3); }
.people { list-style: none; padding: 0; margin: var(--space-2) 0; }
.people li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-1) 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
.save { display: flex; align-items: center; gap: var(--space-3); max-width: 40rem; }
.held { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); }
</style>
