import { stale, watchVersion } from './lib/version'
import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('./views/HomeView.vue') },
    { path: '/members', name: 'members', component: () => import('./views/MembersView.vue') },
    { path: '/members/new', name: 'member-new', component: () => import('./views/MemberView.vue') },
    { path: '/members/:id(\\d+)', name: 'member', component: () => import('./views/MemberView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/badges', name: 'badges', component: () => import('./views/BadgesView.vue') },
    { path: '/badges/new', name: 'badge-new', component: () => import('./views/BadgeEditView.vue') },
    { path: '/badges/:id([a-z0-9_]+)/edit', name: 'badge-edit', component: () => import('./views/BadgeEditView.vue'), props: true },
    { path: '/badges/:id([a-z0-9_]+)', name: 'badge', component: () => import('./views/BadgeView.vue'), props: true },
    { path: '/members/:id(\\d+)/badges/:badgeId([a-z0-9_]+)', name: 'member-badge', component: () => import('./views/MemberBadgeView.vue'), props: (r) => ({ id: Number(r.params.id), badgeId: String(r.params.badgeId) }) },
    { path: '/calendar', name: 'calendar', component: () => import('./views/CalendarView.vue') },
    { path: '/events/new', name: 'event-new', component: () => import('./views/EventEditView.vue') },
    { path: '/events/:id(\\d+)/edit', name: 'event-edit', component: () => import('./views/EventEditView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/events/:id(\\d+)', name: 'event', component: () => import('./views/EventView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/suggestions', name: 'proposals', component: () => import('./views/SuggestionsView.vue') },
    { path: '/suggest', name: 'proposal-new', component: () => import('./views/ProposalView.vue') },
    { path: '/suggestions/:id(\\d+)', name: 'proposal', component: () => import('./views/ProposalView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/forms', name: 'forms', component: () => import('./views/FormsView.vue') },
    { path: '/events/:id(\\d+)/form', name: 'event-form', component: () => import('./views/ActivityFormView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/events/:id(\\d+)/consent/:memberId(\\d+)', name: 'consent', component: () => import('./views/ConsentView.vue'), props: (r) => ({ id: Number(r.params.id), memberId: Number(r.params.memberId) }) },
    { path: '/events/:id(\\d+)/plan', name: 'event-plan', component: () => import('./views/EventPlanView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/events/:id(\\d+)/camp', name: 'event-camp', component: () => import('./views/CampPlanView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/events/:id(\\d+)/emergency', name: 'event-emergency', component: () => import('./views/EmergencyListView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/events/:id(\\d+)/sheet', name: 'event-sheet', component: () => import('./views/SignupSheetView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/qualifications', name: 'qualifications', component: () => import('./views/QualificationsView.vue') },
    { path: '/group', name: 'group', component: () => import('./views/GroupView.vue') },
    { path: '/incidents', name: 'incidents', component: () => import('./views/IncidentsView.vue') },
    { path: '/inventory', name: 'inventory', component: () => import('./views/InventoryPageView.vue') },
    { path: '/members/:id(\\d+)/receipt', name: 'receipt', component: () => import('./views/ReceiptView.vue'), props: (r) => ({ id: Number(r.params.id), from: String(r.query.from ?? ''), to: String(r.query.to ?? '') }) },
    { path: '/members/:id(\\d+)/record', name: 'member-record', component: () => import('./views/MemberRecordView.vue'), props: (r) => ({ id: Number(r.params.id), year: String(r.query.year ?? '') }) },
    { path: '/design', name: 'design', component: () => import('./views/DesignView.vue') },
    { path: '/try', name: 'try', component: () => import('./views/TryView.vue') },
    { path: '/papers', name: 'papers', component: () => import('./views/RecordsView.vue') },
    { path: '/records', redirect: '/papers' },
    { path: '/rollover', name: 'rollover', component: () => import('./views/RollOverView.vue') },
    { path: '/reports/readiness', redirect: '/qualifications' },
    { path: '/reports/season', redirect: '/reports' },
    { path: '/events/:id(\\d+)/door', name: 'door', component: () => import('./views/DoorView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/changelog', name: 'changelog', component: () => import('./views/ChangeLogView.vue') },
    { path: '/planning', name: 'planning', component: () => import('./views/PlanningView.vue') },
    { path: '/books', name: 'books', component: () => import('./views/BooksView.vue') },
    { path: '/waitlist', name: 'waitlist', component: () => import('./views/WaitlistView.vue') },
    { path: '/reports', name: 'reports', component: () => import('./views/ReportsView.vue') },
    { path: '/fees', name: 'fees', component: () => import('./views/FeesView.vue') },
    { path: '/messages', name: 'messages', component: () => import('./views/MessagesView.vue') },
    { path: '/messages/new', name: 'message-new', component: () => import('./views/MessageComposeView.vue') },
    { path: '/messages/:id(\\d+)', name: 'message', component: () => import('./views/MessageView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/test-centre', name: 'test-centre', component: () => import('./views/TestCentreView.vue') },
    { path: '/it', name: 'it', component: () => import('./views/ItView.vue') },
    { path: '/it/import', name: 'it-import', component: () => import('./views/ImportView.vue') },
    { path: '/it/myscouts', name: 'it-myscouts', component: () => import('./views/MyScoutsImportView.vue') },
    { path: '/people', name: 'people', component: () => import('./views/PeopleView.vue') },
    { path: '/inbox', name: 'inbox', component: () => import('./views/InboxView.vue') },
    { path: '/inbox/:id(\\d+)', name: 'thread', component: () => import('./views/ThreadView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/contact', name: 'contact', component: () => import('./views/ContactView.vue') },
    { path: '/patrols', name: 'patrols', component: () => import('./views/PatrolsView.vue') },
    { path: '/:rest(.*)*', name: 'not-found', component: () => import('./views/NotFoundView.vue') },
  ],
})

// After an update the page files have new names: a tab opened before it asks for
// ones that are gone, and the click would do nothing. Load the page afresh instead.
router.onError((error, to) => {
  if (!/dynamically imported module|Importing a module script failed|error loading dynamically/i.test(String(error?.message ?? error))) return
  const KEY = 'tracker.reloadedFor'
  if (sessionStorage.getItem(KEY) === to.fullPath) return // once per page, never a loop
  sessionStorage.setItem(KEY, to.fullPath)
  window.location.assign(to.fullPath)
})
router.afterEach(() => sessionStorage.removeItem('tracker.reloadedFor'))
// A newer build is out: the next page opened is loaded from the server, so nobody has to reload by hand.
router.beforeEach((to, from) => {
  // Only on going to another page: a change of tab or filter within one keeps what was typed there.
  if (!stale.value || !from.name || to.path === from.path) return true
  window.location.assign(to.fullPath)
  return false
})
watchVersion()

// Shown inside the studio's frame: tell it which page this is (the address only). Only a page of this same site is told.
if (window.parent !== window) router.afterEach((to) => window.parent.postMessage({ type: 'tracker-page', path: to.fullPath }, window.location.origin))
