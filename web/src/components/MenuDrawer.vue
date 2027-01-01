<script setup lang="ts">
// The hamburger menu: a drawer from the left with the pages this person has.
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Icon, { type IconName } from './Icon.vue'
import { useSession } from '../stores/session'
import { theme, type Theme } from '../stores/theme'
import { signOut } from '../lib/install'
import { canSignOut } from '../lib/version'

const THEMES: [Theme, string][] = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]

defineProps<{ pages: { to: string; label: string; icon: IconName }[] }>()
const session = useSession()
const route = useRoute()
const drawer = ref<HTMLDialogElement | null>(null)

// Pinned: the menu stays open beside the page, on screens wide enough for both.
const PIN = 'tracker.menuPinned'
const wants = ref(localStorage.getItem(PIN) === '1')
const wideQuery = window.matchMedia('(min-width: 64rem)')
const wide = ref(wideQuery.matches)
const onWide = (e: MediaQueryListEvent) => (wide.value = e.matches)
const pinned = computed(() => wants.value && wide.value)

const open = () => drawer.value?.showModal()
const close = () => drawer.value?.close()
function setPinned(on: boolean) {
  wants.value = on
  localStorage.setItem(PIN, on ? '1' : '0')
}
/** A pinned menu is an open, non-modal dialog: the page beside it stays usable. */
async function apply() {
  await nextTick()
  drawer.value?.close()
  if (pinned.value) drawer.value?.show()
  document.body.classList.toggle('menu-pinned', pinned.value)
}
watch(pinned, apply)
onMounted(() => { wideQuery.addEventListener('change', onWide); apply() })
onUnmounted(() => { wideQuery.removeEventListener('change', onWide); document.body.classList.remove('menu-pinned') })
watch(() => route.fullPath, () => { if (!pinned.value) close() })
</script>

<template>
  <button v-if="!pinned" type="button" class="menu-button" aria-label="Menu" aria-haspopup="dialog" @click="open"><Icon name="menu" /><span v-if="session.tasks" class="bubble-count" :aria-label="`${session.tasks} waiting for you`">{{ session.tasks }}</span></button>
  <dialog ref="drawer" class="drawer" :class="{ pinned }" aria-label="Menu" @click.self="pinned || close()" @cancel="pinned && $event.preventDefault()">
    <div class="drawer-body">
      <div class="drawer-head">
        <strong class="drawer-name"><img class="logo-wide" :src="'/api/logo'" alt="The group’s logo" height="48" /></strong>
        <span class="drawer-tools">
          <button v-if="wide" type="button" class="icon-button" :class="{ on: pinned }" :aria-pressed="pinned" :aria-label="pinned ? 'Unpin menu' : 'Pin menu open'" :title="pinned ? 'Unpin menu' : 'Pin menu open'" @click="setPinned(!pinned)"><Icon name="pin" /></button>
          <button v-if="!pinned" type="button" class="icon-button" aria-label="Close menu" @click="close"><Icon name="close" /></button>
        </span>
      </div>
      <label v-if="session.many" class="drawer-section" :data-section="session.section?.key">Section
        <select :value="session.me?.section" @change="session.switchSection(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="s in session.sections" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </label>
      <nav aria-label="Pages">
        <RouterLink v-for="page in pages" :key="page.to" :to="page.to" :class="{ current: page.to === '/' ? route.path === '/' : route.path.startsWith(page.to) }">
          <Icon :name="page.icon" />{{ page.label }}<span v-if="page.to === '/' && session.tasks" class="bubble-count inline">{{ session.tasks }}</span>
        </RouterLink>
      </nav>
      <div class="drawer-foot">
        <div class="ui-segmented" role="radiogroup" aria-label="Theme">
          <label v-for="[value, label] in THEMES" :key="value" :class="{ on: theme === value }">
            <input v-model="theme" type="radio" name="theme" :value="value" />{{ label }}
          </label>
        </div>
        <p>Signed in as <strong>{{ session.me?.email }}</strong></p>
        <button v-if="canSignOut" type="button" class="ui-button soft sign-out" @click="signOut()">Sign out</button>
      </div>
    </div>
  </dialog>
</template>
