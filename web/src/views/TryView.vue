<script setup lang="ts">
// Things to try on the demo. A step's button makes sure the made-up records it needs are there, shows the
// pages as the person the step is for, and opens the place where it is done.
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { SCOUTS_SECTION, type Demo } from 'shared'
import { api, problemText, SECTION, VIEW_AS } from '../api'
import { useSession } from '../stores/session'
import { UiButton, UiNotice, UiPageHeading, UiTag, toast } from '../ui'

/** on: done on a demo event's page (that part of it): the camp, or the event named by at. who: done on the demo youth's page. */
interface Step { key: string; title: string; how: string; to: string; as?: string; on?: '' | '/emergency' | '/sheet' | '#sign-up-sheet'; at?: 'sheet' | 'adults'; who?: boolean }
const GROUPS: { title: string; steps: Step[] }[] = [
  { title: 'Events', steps: [
    { key: 'event-make', title: 'Make an event', how: 'A meeting or a camp, with a place and a time. Choose who it is for.', to: '/events/new', as: 'Senior Scouter' },
    { key: 'event-answer', title: 'Answer for a youth', how: 'Apple Day is waiting for an answer: say whether your youth is coming, from the home page.', to: '/', as: 'Parent' },
    { key: 'event-signup', title: 'Sign up for a shift, as a parent', how: 'Apple Day runs over two days. Pick a day, tap a shift, and sign up yourself or your youth. Then take something to bring, with a note.', to: '/calendar', at: 'sheet', on: '#sign-up-sheet', as: 'Parent' },
    { key: 'event-signup-youth', title: 'Sign up for a shift, as a youth', how: 'The same sheet as a youth sees it. Take a shift at the hardware store table.', to: '/calendar', at: 'sheet', on: '#sign-up-sheet', as: 'Youth' },
    { key: 'event-adults', title: 'Answer for an adults’ event', how: 'The park clean-up is for adults only. Say you are coming, add a partner or a guest, and take a shift.', to: '/calendar', at: 'adults', on: '', as: 'Parent' },
    { key: 'event-sheet', title: 'Change a sign-up sheet', how: 'On Apple Day, change the sheet: add a shift and something to bring, and say who each is for.', to: '/calendar', at: 'sheet', on: '#sign-up-sheet', as: 'Senior Scouter' },
    { key: 'event-search', title: 'Find an event', how: 'In the calendar list, search for a past camp.', to: '/calendar' },
    { key: 'event-suggest', title: 'Suggest an event', how: 'Suggest something the troop could do.', to: '/suggest', as: 'Youth' },
    { key: 'event-suggest-answer', title: 'Answer a suggestion', how: 'A youth has suggested a sledding afternoon. Put it on the calendar, or say why not.', to: '/suggestions', as: 'Senior Scouter' },
  ] },
  { title: 'Meeting night', steps: [
    { key: 'roll-take', title: 'Take attendance', how: 'A meeting is on now, so “Who is here?” is at the top of the home page. Tap names as people arrive.', to: '/', as: 'Scouter' },
    { key: 'roll-hours', title: 'Check hours and nights', how: 'See what attendance has added up to, in the hours report.', to: '/reports', as: 'Senior Scouter' },
    { key: 'roll-emergency', title: 'Open the emergency list', how: 'For the demo camp: who is coming, their contacts and health notes, and the plan to print.', to: '/calendar', on: '/emergency', as: 'Senior Scouter' },
    { key: 'roll-print', title: 'Print who is going', how: 'The demo camp’s list of who is going, with a box to tick at the door.', to: '/calendar', on: '/sheet', as: 'Senior Scouter' },
  ] },
  { title: 'Badges', steps: [
    { key: 'badge-ready', title: 'Mark work ready for review', how: 'On your youth’s page, open a badge and mark a requirement ready for a Scouter to look at.', to: '/members', who: true, as: 'Parent' },
    { key: 'badge-sign', title: 'Sign off badge work', how: 'Two requirements wait for review: they are on the home page. Open one and sign it off.', to: '/', as: 'Scouter' },
    { key: 'badge-box', title: 'Hand out a badge', how: 'In Inventory, hand out a badge and check the count in the box.', to: '/inventory', as: 'Senior Scouter' },
    { key: 'badge-hide', title: 'Choose what is listed', how: 'On Badges, hide a group of badges for the section and bring it back.', to: '/badges', as: 'Senior Scouter' },
  ] },
  { title: 'People', steps: [
    { key: 'patrol-move', title: 'Arrange patrols', how: 'Drag a name to another patrol, then undo it.', to: '/patrols', as: 'Scouter' },
    { key: 'member-edit', title: 'Check a member’s details', how: 'A youth’s page: their contact and health details, badges and wallet.', to: '/members', who: true, as: 'Senior Scouter' },
    { key: 'family-edit', title: 'Update your own family', how: 'On your youth’s page, change a phone number or a health note.', to: '/members', who: true, as: 'Parent' },
    { key: 'reach-me', title: 'Choose how to be reached', how: 'Pick email, text or the app, and quiet hours.', to: '/contact', as: 'Parent' },
  ] },
  { title: 'Messages', steps: [
    { key: 'msg-send', title: 'Send a message', how: 'Write to a patrol, by email and text. On the demo nothing is really sent: see it in the test centre.', to: '/messages/new', as: 'Senior Scouter' },
    { key: 'msg-ask', title: 'Write to the Scouter team', how: 'Ask the team a question.', to: '/inbox?new=1', as: 'Parent' },
    { key: 'msg-team', title: 'Answer a family', how: 'A family has asked what to pack for winter camp. Answer them.', to: '/inbox', as: 'Scouter' },
  ] },
  { title: 'Money and gear', steps: [
    { key: 'money-pay', title: 'See what is owing', how: 'Your youth’s wallet: what is owing for the demo camp, and how to pay by e-transfer.', to: '/members', who: true, as: 'Parent' },
    { key: 'money-wallet', title: 'Record a payment', how: 'In Wallets, open someone who owes and record a payment.', to: '/fees', as: 'Senior Scouter' },
    { key: 'money-etransfer', title: 'Confirm an e-transfer', how: 'A family says they sent $45. At the top of Wallets, mark it arrived.', to: '/fees', as: 'Senior Scouter' },
    { key: 'money-receipt', title: 'Hand in a receipt', how: 'In Books, add a receipt with a photo and see what is read from it.', to: '/books', as: 'Senior Scouter' },
    { key: 'gear-seacan', title: 'Take gear out of the seacan', how: 'In Inventory, take an item out for your section and bring it back with a note.', to: '/inventory', as: 'Scouter' },
  ] },
]
const session = useSession()
const router = useRouter()
const problem = ref('')
const busy = ref('')
/** The stand-in a step is tried as. Without one named, the tester's own sign-in. */
const standIn = (s: Step, d: Demo) => ({ 'Senior Scouter': 'leader', Scouter: 'leader-basic', Parent: d.family ? `family:${d.family}` : '', Youth: d.youth ? `youth:${d.youth}` : '' })[s.as ?? ''] ?? ''
function where(s: Step, d: Demo) {
  if (d.thread && s.key === 'msg-team') return `/inbox/${d.thread}`
  if (d.proposal && s.key === 'event-suggest-answer') return `/suggestions/${d.proposal}`
  if (s.who && d.youth) return `/members/${d.youth}`
  if (s.at && d[s.at]) return `/events/${d[s.at]}${s.on ?? ''}`
  if (s.on !== undefined && d.camp) return `/events/${d.camp}${s.on}`
  return s.to
}
async function go(s: Step) {
  busy.value = s.key; problem.value = ''
  try {
    const d = await api.demoReady()
    const key = standIn(s, d)
    if (s.as && !key) throw new Error('none')
    // The demo is in the Scouts section.
    localStorage.setItem(SECTION, String(SCOUTS_SECTION))
    if (key) localStorage.setItem(VIEW_AS, key)
    else localStorage.removeItem(VIEW_AS)
    await session.load()
    toast(s.as ? `You are now seeing the pages as ${s.as === 'Youth' ? 'a youth' : `a ${s.as}`}.` : 'Ready.')
    await router.push(where(s, d))
  } catch (e) { problem.value = e instanceof Error && e.message === 'none' ? 'The demo has no family or youth to try this as. Reset the demo and try again.' : problemText(e) }
  busy.value = ''
}
</script>

<template>
  <UiPageHeading title="Try it" />
  <UiNotice v-if="problem" tone="problem">{{ problem }}</UiNotice>
  <p class="quiet">Each button sets up what the step needs, shows you the pages as the right person, and takes you there. Everything is made up, and nothing is sent to anyone. To be yourself again, choose “Myself” in the switcher at the bottom.</p>
  <section v-for="g in GROUPS" :key="g.title" :aria-label="g.title">
    <h2>{{ g.title }}</h2>
    <div v-for="s in g.steps" :key="s.key" class="step">
      <div class="what">
        <div><strong>{{ s.title }}</strong> <UiTag v-if="s.as" tone="section">As {{ s.as }}</UiTag></div>
        <p class="does">{{ s.how }}</p>
      </div>
      <UiButton :busy="busy === s.key" :disabled="!!busy && busy !== s.key" :aria-label="`Try it: ${s.title}`" @click="go(s)">Try it</UiButton>
    </div>
  </section>
</template>

<style scoped>
.step { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-3); margin-bottom: var(--space-2); background: var(--card); }
.what { min-width: 0; }
.does { margin: var(--space-1) 0 0; color: var(--quiet); }
.step :deep(.ui-button) { flex: none; white-space: nowrap; }
</style>
