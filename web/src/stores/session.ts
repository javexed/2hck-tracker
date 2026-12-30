import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Demo, Home, Me, MemberRole, Permission } from 'shared'
import { approves, staff, ROLE_LABELS } from 'shared'
import { api, ApiError, onSectionFollowed, SECTION } from '../api'
import { router } from '../router'
import { toast } from '../lib/toast'

/** Who is signed in, or why nobody is. */
export const useSession = defineStore('session', () => {
  const me = ref<Me | null>(null)
  const problem = ref('')
  const loaded = ref(false)
  /** How many things on the home page need this person: shown on the menu. */
  const tasks = ref(0)
  /** Messages are written to the test centre instead of being sent. */
  const testMessaging = ref(false)
  /** This copy of the tracker shows the Studio's button (a preview copy; the real tracker only where that was chosen). */
  const studioHere = ref(false)
  /** A commissioner who is also a parent: has youth of their own on the roster. */
  const hasFamily = ref(false)
  /** The person really signed in is a tester: they have the Try it checklist. */
  const realTester = ref(false)
  /** The preview copy's demo: made-up things kept ready to try. Null on the real tracker. */
  const demo = ref<Demo | null>(null)
  async function resetDemo() { demo.value = await api.resetDemo(); void countTasks() }

  async function load() {
    try {
      me.value = await api.me()
      problem.value = ''
    } catch (e) {
      me.value = null
      problem.value = e instanceof ApiError ? e.message : 'The tracker could not be reached'
    }
    loaded.value = true
    void countTasks()
    hasFamily.value = false
    if (approves(me.value?.role)) void api.members().then((m) => (hasFamily.value = m.length > 0), () => {})
    if (me.value) void api.messaging().then((m) => (testMessaging.value = m.test), () => {})
    if (me.value) void api.studioOn().then((s) => (studioHere.value = s.on), () => {})
    // The checklist belongs to the person really signed in: it stays while they look as someone else.
    if (me.value) void api.demo().then((d) => (demo.value = d.on ? d : null), () => (demo.value = null))
    if (me.value) void api.tryIt().then(() => (realTester.value = true), () => (realTester.value = false))
  }
  async function countTasks(home?: Home) {
    if (!me.value) return (tasks.value = 0)
    try {
      const h = home ?? (await api.home())
      const t = h.team
      tasks.value = h.answers.length + h.consents.length + h.confirm.length + h.owing.length + h.replies.length + h.proposals.filter((p) => p.toDecide || p.status === 'returned').length
        + h.elsewhere.reduce((n, s) => n + s.events.length + s.proposals + (s.review ? 1 : 0) + (s.owing ? 1 : 0), 0)
        + (t ? (t.review?.length ?? 0) + (t.events?.length ?? 0) + (t.inbox?.length ?? 0) + (t.approve?.length ?? 0) + (t.owing?.people ? 1 : 0) : 0)
    } catch {
      tasks.value = 0
    }
  }

  const may = (p: Permission) => !!me.value?.permissions.includes(p)
  /** Same rules as the server's (server/src/rules.ts); the server has the last word. */
  const seesRoster = computed(() => staff(me.value?.role) && (may('basic') || may('administer')))
  const editsRoster = computed(() => may('administer'))
  /** The studio lets these in (studio/server.mjs asks the tracker the same thing). */
  const opensStudio = computed(() => studioHere.value && (may('administer') || may('studio')))
  const schedules = computed(() => staff(me.value?.role) && may('schedule'))
  const decidesForms = computed(() => approves(me.value?.role))
  const seesForms = computed(() => decidesForms.value || seesRoster.value || schedules.value)
  const handlesMoney = computed(() => staff(me.value?.role) && may('money'))

  const sendsMessages = computed(() => staff(me.value?.role) && may('messages'))
  /** Reads the team inbox and answers a family: every leader. */
  const answersFamilies = computed(() => me.value?.role === 'leader' || sendsMessages.value)
  /** The section in view, with its own words (a Pack has Lairs), and the others this person may switch to. */
  const sections = computed(() => me.value?.sections ?? [])
  const section = computed(() => sections.value.find((s) => s.id === me.value?.section) ?? null)
  /** The section's own words, in lower case: "lair", "cub", "pack". */
  const words = computed(() => ({ group: (section.value?.smallGroup ?? 'Patrol').toLowerCase(), youth: (section.value?.youth ?? 'Scout').toLowerCase(), unit: (section.value?.unit ?? 'Troop').toLowerCase() }))
  /** The same with capitals, for headings and labels. */
  const names = computed(() => ({ group: section.value?.smallGroup ?? 'Patrol', youth: section.value?.youth ?? 'Scout', unit: section.value?.unit ?? 'Troop' }))
  /** A member's role as this section says it: a youth member of the Pack is a Cub. */
  const roleLabel = (role: MemberRole) => (role === 'scout' ? (section.value?.youth ?? ROLE_LABELS.scout) : role === 'troop_leader' ? `${section.value?.unit ?? 'Troop'} Leader` : ROLE_LABELS[role])
  /** A youth whose section takes event suggestions. */
  const suggests = computed(() => me.value?.role === 'youth' && !!section.value?.youthSuggest)
  /** In more than one section: the section is named wherever something is sent or recorded. */
  const many = computed(() => sections.value.length > 1)
  /** " · Cubs" after a label, for those in more than one section. */
  const inSection = computed(() => (many.value && section.value ? ` · ${section.value.name}` : ''))
  /** The list a page about one record belongs to: the record itself is not in the section switched to. */
  const LISTS: Record<string, string> = {
    member: '/members', 'member-badge': '/members', receipt: '/members', 'member-record': '/members', event: '/calendar', 'event-edit': '/calendar', 'event-form': '/calendar', consent: '/calendar',
    'event-plan': '/calendar', 'event-camp': '/calendar', 'event-emergency': '/calendar', 'event-sheet': '/calendar', proposal: '/suggestions', message: '/messages', badge: '/badges', 'badge-edit': '/badges',
  }
  /** Look at another section: the same kind of page there, or the page given. */
  async function switchSection(id: number, to?: string) {
    if (id !== me.value?.section) {
      localStorage.setItem(SECTION, String(id))
      const list = LISTS[String(router.currentRoute.value.name ?? '')]
      if (!to && list) await router.replace(list)
      await load()
    }
    if (to) await router.push(to)
  }
  // A link to a record of another section was opened: the pages are now in that section.
  onSectionFollowed(async (id) => {
    if (id === me.value?.section) return
    await load()
    if (section.value) toast(`Now in ${section.value.name}`)
  })

  return { sections, section, many, inSection, switchSection, suggests, words, names, roleLabel, hasFamily, testMessaging, studioHere, tasks, countTasks, demo, resetDemo, realTester, answersFamilies, sendsMessages, opensStudio, me, problem, loaded, load, may, seesRoster, editsRoster, schedules, handlesMoney, decidesForms, seesForms }
})
