<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { staff } from 'shared'
import MenuDrawer from './components/MenuDrawer.vue'
import DevSwitcher from './components/DevSwitcher.vue'
import TourBar from './components/TourBar.vue'
import { UiConfirmHost, ask, askText, toast } from './ui'
import { setSelfNamer } from './api'
const router = useRouter()
import type { IconName } from './components/Icon.vue'
import { useSession } from './stores/session'

import { toasts } from './lib/toast'
const session = useSession()
// An adult answering for themself for the first time, whose sign-in only says whose parent they are, gives a name.
setSelfNamer(async () => (/^parent of /i.test(session.me?.name ?? '') ? askText({ title: 'Your name', body: 'As it should appear on the list.', input: 'Name', yes: 'Save' }) : ''))
onMounted(session.load)

// The studio: asking for a change to the tracker, about the page being looked at. For those who administer and those with the "studio" tick;
// not shown inside the studio's own frame.
const route = useRoute()
const framed = window.parent !== window
const studio = computed(() => `/studio/?page=${encodeURIComponent(route.fullPath)}`)

/** The pages this person has, as the menu lists them. */
const pages = computed(() => {
  const list: { to: string; label: string; icon: IconName }[] = [{ to: '/', label: 'Home', icon: 'home' }]
  if (!session.me) return list
  // A scout has no family list: straight to their own badges.
  // A commissioner has a family list only when their own youth are on the roster.
  if (!session.decidesForms || session.hasFamily) list.push({ to: '/members', label: session.seesRoster ? 'Members' : session.me.role === 'youth' ? 'My badges' : 'My family', icon: session.me.role === 'youth' ? 'badges' : 'members' })
  if (session.seesRoster || session.me.arrangesPatrols) list.push({ to: '/patrols', label: `${session.section?.smallGroup ?? 'Patrol'}s`, icon: 'patrols' })
  if (session.editsRoster) list.push({ to: '/people', label: 'Sign-ins', icon: 'people' })
  list.push({ to: '/calendar', label: 'Calendar', icon: 'calendar' })
  list.push({ to: '/badges', label: session.me.role === 'youth' ? 'All badges' : 'Badges', icon: session.me.role === 'youth' ? 'forms' : 'badges' })
  if (session.seesForms) list.push({ to: '/forms', label: 'Forms', icon: 'forms' })
  if (session.handlesMoney) list.push({ to: '/fees', label: 'Wallets', icon: 'fees' })
  if (session.handlesMoney || session.decidesForms) list.push({ to: '/books', label: 'Books', icon: 'books' })
  else if (session.seesRoster) list.push({ to: '/books', label: 'My receipts', icon: 'books' })
  if (session.decidesForms) list.push({ to: '/group', label: 'Group overview', icon: 'overview' })
  if (session.sendsMessages || session.decidesForms) list.push({ to: '/messages', label: 'Messages', icon: 'send' })
  if (session.answersFamilies) list.push({ to: '/inbox', label: 'Inbox', icon: 'inbox' })
  if ((staff(session.me.role) && session.may('badges')) || session.seesRoster || session.decidesForms) list.push({ to: '/inventory', label: 'Inventory', icon: 'inventory' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/qualifications', label: 'Scouter readiness', icon: 'readiness' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/planning', label: 'Planning', icon: 'planning' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/incidents', label: 'Incidents', icon: 'incidents' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/papers', label: 'Papers', icon: 'papers' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/reports', label: 'Reports', icon: 'reports' })
  if (session.may('it') || session.editsRoster || session.decidesForms) list.push({ to: '/changelog', label: 'Change log', icon: 'history' })
  if (session.may('it')) list.push({ to: '/it', label: 'IT setup', icon: 'settings' })
  if (session.editsRoster && session.testMessaging) list.push({ to: '/test-centre', label: 'Test centre', icon: 'test' })
  else if (!session.answersFamilies) list.push({ to: '/inbox', label: 'Scouter team', icon: 'team' })
  list.push({ to: '/contact', label: 'How to reach me', icon: 'contact' })
  if (session.realTester) list.push({ to: '/try', label: 'Try it', icon: 'checklist' })
  if (session.editsRoster) list.push({ to: '/design', label: 'Design system', icon: 'design' })
  return list
})
import { offline } from './lib/install'
// The demo (the preview copy only): its made-up meeting, camp, messages and gear as they started.
const resetting = ref(false)
async function reset() {
  if (!(await ask({ title: 'Reset the demo?', body: 'The demo’s meeting, camp, messages, money and seacan go back to how they started. Anything else you added stays.', yes: 'Reset' }))) return
  resetting.value = true
  try { await session.resetDemo(); toast('The demo is as it started.'); await router.push('/') } catch { toast('The reset did not work.') }
  resetting.value = false
}
</script>

<template>
  <div v-if="session.demo" class="demo-bar no-print" role="note">Demo: made-up data. Nothing is sent to anyone. <button v-if="session.demo.mayReset" type="button" :disabled="resetting" @click="reset">{{ resetting ? 'Resetting…' : 'Reset the demo' }}</button></div>
  <header class="bar" :data-section="session.many ? session.section?.key : undefined">
    <MenuDrawer v-if="session.me" :pages="pages" />
    <RouterLink to="/" class="name"><img class="logo-wide" :src="'/api/logo'" alt="The group’s logo" height="36" /><span class="name-rest">Tracker</span></RouterLink>
    <template v-if="session.many">
      <select class="section-pick no-print" aria-label="Section" :value="session.me?.section" @change="session.switchSection(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="s in session.sections" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
      <span class="section-chip">{{ session.section?.name }}</span>
    </template>
    <span v-if="session.me" class="who" :title="session.me.email">{{ session.me.name }}</span>
  </header>
  <div v-if="offline" class="offline-bar no-print" role="status">No connection. Showing what was saved on this device; changes cannot be saved until you are back online.</div>
  <main>
    <p v-if="!session.loaded">Loading…</p>
    <p v-else-if="session.problem" class="problem" role="alert">{{ session.problem }}</p>
    <RouterView v-else :key="`${session.me?.id}-${session.me?.section}`" />
  </main>
  <div class="toasts" role="status" aria-live="polite"><TransitionGroup name="toast"><div v-for="t in toasts" :key="t.id" class="toast">{{ t.text }}</div></TransitionGroup></div>
  <a v-if="session.opensStudio && !framed" :href="studio" class="studio-button no-print" title="Ask for a change to the tracker" aria-label="Open the studio: ask for a change to the tracker">
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M10 3l1.9 5.1L17 10l-5.1 1.9L10 17l-1.9-5.1L3 10l5.1-1.9L10 3zm8 10l.95 2.55L21.5 16.5l-2.55.95L18 20l-.95-2.55-2.55-.95 2.55-.95L18 13z" /></svg>
  </a>
  <UiConfirmHost />
  <TourBar v-if="session.loaded && session.demo && session.realTester" />
  <DevSwitcher v-if="session.loaded" />
</template>