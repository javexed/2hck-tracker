<script setup lang="ts">
// Inventory: the badge box for those who sign off badges, and the gear list for those who see the section's records.
import { computed, ref } from 'vue'
import { staff } from 'shared'
import { useSession } from '../stores/session'
import GearList from '../components/GearList.vue'
import SeacanList from '../components/SeacanList.vue'
import InventoryView from './InventoryView.vue'
import { UiEmpty, UiPageHeading, UiTabs } from '../ui'

const session = useSession()
const tabs = computed(() => [
  ...(staff(session.me?.role) && session.may('badges') ? [{ id: 'badges' as const, label: 'Badges' }] : []),
  ...(session.seesRoster || session.decidesForms ? [{ id: 'gear' as const, label: 'Gear' }, { id: 'seacan' as const, label: 'Seacan' }] : []),
])
const tab = ref<'badges' | 'gear' | 'seacan'>(tabs.value[0]?.id ?? 'gear')
</script>

<template>
  <UiPageHeading :title="`Inventory${session.inSection}`" />
  <UiEmpty v-if="!tabs.length" title="Nothing here for you" />
  <template v-else-if="tabs.length === 1">
    <h2>{{ tabs[0]!.label }}</h2>
    <InventoryView v-if="tabs[0]!.id === 'badges'" embedded />
    <GearList v-else />
  </template>
  <UiTabs v-else v-model="tab" label="Inventory" :tabs="tabs">
    <template #badges><InventoryView embedded /></template>
    <template #gear><GearList /></template>
    <template #seacan><SeacanList /></template>
  </UiTabs>
</template>
