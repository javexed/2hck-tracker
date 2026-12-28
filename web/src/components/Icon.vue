<script setup lang="ts">
// The few line icons of the menu, drawn here.
export type IconName = 'home' | 'members' | 'patrols' | 'badges' | 'calendar' | 'fees' | 'forms' | 'menu' | 'close' | 'pin' | 'messages' | 'contact' | 'inbox' | 'people'
defineProps<{ name: IconName }>()
</script>

<template>
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'home'">
      <path d="M3.5 11 12 4l8.5 7" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-5h4v5" />
    </template>
    <template v-else-if="name === 'members'">
      <circle cx="9" cy="8" r="3.2" /><path d="M3.5 19.5c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5" />
      <circle cx="16.5" cy="9" r="2.5" /><path d="M15.5 14.6c2.4-.3 4.4 1.1 5 4.4" />
    </template>
    <template v-else-if="name === 'patrols'">
      <path d="M5 21V4" /><path d="M5 4.5h12l-2.5 4 2.5 4H5" />
    </template>
    <template v-else-if="name === 'badges'">
      <circle cx="12" cy="9.5" r="5.5" /><path d="m8.5 13.8-1.5 6.7 5-2.5 5 2.5-1.5-6.7" />
    </template>
    <template v-else-if="name === 'calendar'">
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" />
    </template>
    <template v-else-if="name === 'fees'">
      <rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6.5 9.5v5M17.5 9.5v5" />
    </template>
    <template v-else-if="name === 'forms'">
      <path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12l1.5 1.5L15 10M10 17h5" />
    </template>
    <template v-else-if="name === 'messages'">
      <path d="M3.5 6h17v12h-17z" /><path d="m3.5 7 8.5 6 8.5-6" />
    </template>
    <template v-else-if="name === 'people'">
      <circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /><path d="m17.5 4.5 1.2 1.2 2.3-2.4" />
    </template>
    <template v-else-if="name === 'inbox'">
      <path d="M4 5h16l1 9v5H3v-5z" /><path d="M3 14h5l1 2h6l1-2h5" />
    </template>
    <template v-else-if="name === 'contact'">
      <path d="M12 21a9 9 0 1 1 9-9v1.5a2.5 2.5 0 0 1-5 0V12a4 4 0 1 0-4 4" />
    </template>
    <template v-else-if="name === 'pin'">
      <path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" />
    </template>
    <template v-else-if="name === 'close'">
      <path d="M6 6l12 12M18 6 6 18" />
    </template>
    <template v-else>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </template>
  </svg>
</template>
