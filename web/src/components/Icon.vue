<script setup lang="ts">
// The few line icons of the menu, drawn here.
export type IconName = 'home' | 'members' | 'patrols' | 'badges' | 'calendar' | 'fees' | 'books' | 'checklist' | 'send' | 'reports' | 'papers' | 'incidents' | 'history' | 'overview' | 'planning' | 'inventory' | 'settings' | 'readiness' | 'test' | 'design' | 'team' | 'forms' | 'menu' | 'close' | 'pin' | 'messages' | 'contact' | 'inbox' | 'people'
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
    <template v-else-if="name === 'books'">
      <path d="M5 4.5h11.5a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z" /><path d="M5 18a2 2 0 0 1 2-2h11.5" /><path d="M9 8.5h6M9 11.5h4" />
    </template>
    <template v-else-if="name === 'send'">
      <path d="M20.5 3.5 3.5 10.5l6.5 3 3 6.5z" /><path d="m20.5 3.5-10.5 10" />
    </template>
    <template v-else-if="name === 'reports'">
      <path d="M4 20.5h16.5" /><path d="M7 20V12M12 20V5M17 20v-6" />
    </template>
    <template v-else-if="name === 'papers'">
      <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4.5l2 2.5H19a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />
    </template>
    <template v-else-if="name === 'incidents'">
      <path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.5M12 17.2v.1" />
    </template>
    <template v-else-if="name === 'history'">
      <path d="M4 12a8 8 0 1 0 2.5-5.8" /><path d="M4 4.5v4h4M12 8v4.5l3 1.8" />
    </template>
    <template v-else-if="name === 'overview'">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.2" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.2" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.2" />
    </template>
    <template v-else-if="name === 'planning'">
      <circle cx="12" cy="12" r="8.5" /><path d="m15.5 8.5-2 5-5 2 2-5z" />
    </template>
    <template v-else-if="name === 'inventory'">
      <path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z" /><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8" />
    </template>
    <template v-else-if="name === 'settings'">
      <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="17" r="2" />
    </template>
    <template v-else-if="name === 'readiness'">
      <path d="M12 3.5 19 6v5.5c0 4.3-2.8 7.4-7 9-4.2-1.6-7-4.7-7-9V6z" /><path d="m9 12 2.2 2.2L15.2 10" />
    </template>
    <template v-else-if="name === 'test'">
      <path d="M9.5 3.5h5M10.5 3.5v6L5 19a1.2 1.2 0 0 0 1 1.8h12a1.2 1.2 0 0 0 1-1.8l-5.5-9.5v-6" /><path d="M8 15h8" />
    </template>
    <template v-else-if="name === 'design'">
      <path d="M4 20.5 15.5 9l-2-2L2 18.5" transform="translate(1.5 0)" /><path d="m15 5.5 2-2 3.5 3.5-2 2z" />
    </template>
    <template v-else-if="name === 'team'">
      <path d="M4 5.5h16v10.5H10.5L6.5 19.5V16H4z" /><path d="M8 9.5h8M8 12.5h5" />
    </template>
    <template v-else-if="name === 'checklist'">
      <path d="m4 6.5 1.5 1.5L8 5.5M4 12.5l1.5 1.5L8 11.5M4 18.5l1.5 1.5L8 17.5" /><path d="M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5" />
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
