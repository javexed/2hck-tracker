<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { SMS_CHOICE_LABELS, type SmsChoice } from 'shared'
import { api, problemText } from '../api'

const CHOICES = Object.keys(SMS_CHOICE_LABELS) as SmsChoice[]
const email = ref('')
const f = reactive({ sms: 'none' as SmsChoice, phone: '' })
const problem = ref('')
const saved = ref(false)
const loaded = ref(false)
onMounted(async () => {
  try {
    const c = await api.contact()
    email.value = c.email
    Object.assign(f, { sms: c.sms, phone: c.phone })
    loaded.value = true
  } catch (e) {
    problem.value = problemText(e)
  }
})
async function save() {
  problem.value = ''
  saved.value = false
  try {
    const c = await api.saveContact({ sms: f.sms, phone: f.phone })
    Object.assign(f, { sms: c.sms, phone: c.phone })
    saved.value = true
  } catch (e) {
    problem.value = problemText(e)
  }
}
</script>

<template>
  <form v-if="loaded" class="form" @submit.prevent="save">
    <h1>How to reach me</h1>
    <p>Messages from your Scouters go to <strong>{{ email }}</strong>.</p>
    <fieldset>
      <legend>Text messages</legend>
      <label v-for="c in CHOICES" :key="c" class="check"><input v-model="f.sms" type="radio" name="sms" :value="c" />{{ SMS_CHOICE_LABELS[c] }}</label>
      <label v-if="f.sms !== 'none'">Mobile number<input v-model="f.phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="905-555-0123" required maxlength="30" /></label>
      <p v-if="f.sms !== 'none'" class="quiet small">By choosing texts you agree to get them from your Scouters at this number. Change this to “Email only” at any time to stop them.</p>
    </fieldset>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="row">
      <button type="submit">Save</button>
      <span v-if="saved" class="quiet" role="status">Saved.</span>
    </div>
  </form>
  <p v-else-if="problem" class="problem" role="alert">{{ problem }}</p>
</template>
