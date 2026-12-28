<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { staff } from 'shared'
import MenuDrawer from './components/MenuDrawer.vue'
import DevSwitcher from './components/DevSwitcher.vue'
import { UiConfirmHost } from './ui'
import type { IconName } from './components/Icon.vue'
import { useSession } from './stores/session'

import { toasts } from './lib/toast'
const session = useSession()
onMounted(session.load)

// The studio: asking for a change to the tracker, about the page being looked at. For those who administer;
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
  if (session.editsRoster) list.push({ to: '/patrols', label: `${session.section?.smallGroup ?? 'Patrol'}s`, icon: 'patrols' })
  if (session.editsRoster) list.push({ to: '/people', label: 'Sign-ins', icon: 'people' })
  list.push({ to: '/calendar', label: 'Calendar', icon: 'calendar' })
  list.push({ to: '/badges', label: session.me.role === 'youth' ? 'All badges' : 'Badges', icon: session.me.role === 'youth' ? 'forms' : 'badges' })
  if (session.seesForms) list.push({ to: '/forms', label: 'Forms', icon: 'forms' })
  if (session.handlesMoney) list.push({ to: '/fees', label: 'Wallets', icon: 'fees' })
  if (session.decidesForms) list.push({ to: '/group', label: 'Group overview', icon: 'forms' })
  if (session.sendsMessages || session.decidesForms) list.push({ to: '/messages', label: 'Messages', icon: 'messages' })
  if (session.sendsMessages) list.push({ to: '/inbox', label: 'Inbox', icon: 'inbox' })
  if (staff(session.me.role) && session.may('badges')) list.push({ to: '/inventory', label: 'Badge box', icon: 'badges' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/reports/season', label: 'Season report', icon: 'forms' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/qualifications', label: 'Qualifications', icon: 'people' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/incidents', label: 'Incidents', icon: 'forms' })
  if (session.seesRoster || session.decidesForms) list.push({ to: '/records', label: 'Records and gear', icon: 'forms' })
  if (session.seesRoster) list.push({ to: '/reports', label: 'Reports', icon: 'forms' })
  if (session.may('it')) list.push({ to: '/it', label: 'IT setup', icon: 'contact' })
  if (session.editsRoster && session.testMessaging) list.push({ to: '/test-centre', label: 'Test centre', icon: 'messages' })
  else if (session.me.role !== 'leader' && !session.sendsMessages) list.push({ to: '/inbox', label: 'Scouter team', icon: 'inbox' })
  list.push({ to: '/contact', label: 'How to reach me', icon: 'contact' })
  if (session.editsRoster) list.push({ to: '/design', label: 'Design system', icon: 'forms' })
  return list
})
</script>

<template>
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
  <main>
    <p v-if="!session.loaded">Loading…</p>
    <p v-else-if="session.problem" class="problem" role="alert">{{ session.problem }}</p>
    <RouterView v-else :key="`${session.me?.id}-${session.me?.section}`" />
  </main>
  <div class="toasts" role="status" aria-live="polite"><TransitionGroup name="toast"><div v-for="t in toasts" :key="t.id" class="toast">{{ t.text }}</div></TransitionGroup></div>
  <a v-if="session.editsRoster && !framed" :href="studio" class="studio-button no-print" title="Ask for a change to the tracker" aria-label="Open the studio: ask for a change to the tracker">
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M10 3l1.9 5.1L17 10l-5.1 1.9L10 17l-1.9-5.1L3 10l5.1-1.9L10 3zm8 10l.95 2.55L21.5 16.5l-2.55.95L18 20l-.95-2.55-2.55-.95 2.55-.95L18 13z" /></svg>
  </a>
  <UiConfirmHost />
  <DevSwitcher v-if="session.loaded" />
</template>
