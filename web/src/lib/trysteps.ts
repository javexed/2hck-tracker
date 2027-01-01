// The things to try on the demo, and the tours that walk through several of them in order.
// Opening a step makes sure the made-up records it needs are there, shows the pages as the person the step
// is for, and goes to the place where it is done.
import { reactive } from 'vue'
import type { Router } from 'vue-router'
import { SCOUTS_SECTION, type Demo } from 'shared'
import { api, SECTION, VIEW_AS } from '../api'
import type { useSession } from '../stores/session'

export type As = 'Parent' | 'Youth' | 'Scouter' | 'Senior Scouter'
/** on: done on a demo event's page (that part of it): the camp, or the event named by at. who: done on the demo youth's page. */
export interface Step { key: string; title: string; how: string; to: string; as?: As; on?: '' | '/emergency' | '/sheet' | '#sign-up-sheet'; at?: 'sheet' | 'adults' | 'offers'; who?: boolean; thread?: boolean; proposal?: boolean }

const S = {
  'event-make': { key: 'event-make', title: 'Make an event', how: 'A meeting or a camp, with a place and a time. Choose who it is for.', to: '/events/new', as: 'Senior Scouter' },
  'event-answer': { key: 'event-answer', title: 'Answer for a youth', how: 'Apple Day is waiting for an answer: say whether your youth is coming, from the home page.', to: '/', as: 'Parent' },
  'event-adults': { key: 'event-adults', title: 'Answer for an adults’ event', how: 'The park clean-up is for adults only. Say you are coming, add a partner or a guest, and take a shift.', to: '/calendar', at: 'adults', on: '', as: 'Parent' },
  'event-search': { key: 'event-search', title: 'Find an event', how: 'In the calendar list, search for a past camp.', to: '/calendar' },
  'event-signup': { key: 'event-signup', title: 'Sign up for a shift, as a parent', how: 'Apple Day runs over two days. Pick a day, tap a shift, and sign up yourself or your youth. Then take something to bring, with a note.', to: '/calendar', at: 'sheet', on: '#sign-up-sheet', as: 'Parent' },
  'event-signup-youth': { key: 'event-signup-youth', title: 'Sign up for a shift, as a youth', how: 'The same sheet as a youth sees it. Take a shift at the hardware store table.', to: '/calendar', at: 'sheet', on: '#sign-up-sheet', as: 'Youth' },
  'event-sheet': { key: 'event-sheet', title: 'Change a sign-up sheet', how: 'On Apple Day, change the sheet: add a shift and something to bring, and say who each is for.', to: '/calendar', at: 'sheet', on: '#sign-up-sheet', as: 'Senior Scouter' },
  'offers-parent': { key: 'offers-parent', title: 'Say every shift you could do, as a parent', how: 'The bottle drive’s sheet takes offers: tick each shift your youth could do. Nothing is promised until a Scouter sends the schedule.', to: '/calendar', at: 'offers', on: '#sign-up-sheet', as: 'Parent' },
  'offers-schedule': { key: 'offers-schedule', title: 'Set the schedule from the offers', how: 'On the bottle drive, press “Suggest a schedule”, move people by hand if you like, then send it. Each family is told its shifts (in the demo, nothing is really sent).', to: '/calendar', at: 'offers', on: '#sign-up-sheet', as: 'Senior Scouter' },
  'event-suggest': { key: 'event-suggest', title: 'Suggest an event', how: 'Suggest something the troop could do.', to: '/suggest', as: 'Youth' },
  'event-suggest-answer': { key: 'event-suggest-answer', title: 'Answer a suggestion', how: 'A youth has suggested a sledding afternoon. Put it on the calendar, or say why not.', to: '/suggestions', proposal: true, as: 'Senior Scouter' },
  'roll-take': { key: 'roll-take', title: 'Take attendance', how: 'A meeting is on now, so “Who is here?” is at the top of the home page. Tap names as people arrive.', to: '/', as: 'Scouter' },
  'roll-hours': { key: 'roll-hours', title: 'Check hours and nights', how: 'See what attendance has added up to, in the hours report.', to: '/reports', as: 'Senior Scouter' },
  'roll-emergency': { key: 'roll-emergency', title: 'Open the emergency list', how: 'For the demo camp: who is coming, their contacts and health notes, and the plan to print.', to: '/calendar', on: '/emergency', as: 'Senior Scouter' },
  'roll-print': { key: 'roll-print', title: 'Print who is going', how: 'The demo camp’s list of who is going, with a box to tick at the door.', to: '/calendar', on: '/sheet', as: 'Senior Scouter' },
  'badge-ready': { key: 'badge-ready', title: 'Mark work ready for review', how: 'On your youth’s page, open a badge and mark a requirement ready for a Scouter to look at.', to: '/members', who: true, as: 'Parent' },
  'badge-sign': { key: 'badge-sign', title: 'Sign off badge work', how: 'Two requirements wait for review: they are on the home page. Open one and sign it off.', to: '/', as: 'Scouter' },
  'badge-hide': { key: 'badge-hide', title: 'Choose what is listed', how: 'On Badges, hide a group of badges for the section and bring it back.', to: '/badges', as: 'Senior Scouter' },
  'patrol-move': { key: 'patrol-move', title: 'Arrange patrols', how: 'Drag a name to another patrol, then undo it.', to: '/patrols', as: 'Scouter' },
  'member-edit': { key: 'member-edit', title: 'Check a member’s details', how: 'A youth’s page: their contact and health details, badges and wallet.', to: '/members', who: true, as: 'Senior Scouter' },
  'family-edit': { key: 'family-edit', title: 'Update your own family', how: 'On your youth’s page, change a phone number or a health note.', to: '/members', who: true, as: 'Parent' },
  'reach-me': { key: 'reach-me', title: 'Choose how to be reached', how: 'Pick email, text or the app, and quiet hours.', to: '/contact', as: 'Parent' },
  'msg-ask': { key: 'msg-ask', title: 'Write to the Scouter team', how: 'Ask the team a question.', to: '/inbox?new=1', as: 'Parent' },
  'msg-team': { key: 'msg-team', title: 'Answer a family', how: 'A family has asked what to pack for winter camp. Answer them.', to: '/inbox', thread: true, as: 'Scouter' },
  'msg-send': { key: 'msg-send', title: 'Send a message', how: 'Write to a patrol, by email and text. On the demo nothing is really sent: see it in the test centre.', to: '/messages/new', as: 'Senior Scouter' },
  'money-pay': { key: 'money-pay', title: 'See what is owing', how: 'Your youth’s wallet: what is owing for the demo camp, and how to pay by e-transfer.', to: '/members', who: true, as: 'Parent' },
  'money-etransfer': { key: 'money-etransfer', title: 'Confirm an e-transfer', how: 'A family says they sent $45. At the top of Wallets, mark it arrived.', to: '/fees', as: 'Senior Scouter' },
  'money-wallet': { key: 'money-wallet', title: 'Record a payment', how: 'In Wallets, open someone who owes and record a payment.', to: '/fees', as: 'Senior Scouter' },
  'money-receipt': { key: 'money-receipt', title: 'Hand in a receipt', how: 'In Books, add a receipt with a photo and see what is read from it.', to: '/books', as: 'Senior Scouter' },
  'gear-seacan': { key: 'gear-seacan', title: 'Take gear out of the seacan', how: 'In Inventory, take an item out for your section and bring it back with a note.', to: '/inventory', as: 'Scouter' },
  'badge-box': { key: 'badge-box', title: 'Hand out a badge', how: 'In Inventory, hand out a badge and check the count in the box.', to: '/inventory', as: 'Senior Scouter' },
} satisfies Record<string, Step>
type Key = keyof typeof S

const pick = (...keys: Key[]): Step[] => keys.map((k) => S[k])
export const GROUPS: { title: string; steps: Step[] }[] = [
  { title: 'Start here', steps: pick('event-answer', 'roll-take', 'badge-sign', 'msg-send', 'money-pay') },
  { title: 'Events', steps: pick('event-make', 'event-answer', 'event-adults', 'event-search') },
  { title: 'Sign-up sheets', steps: pick('event-signup', 'event-signup-youth', 'event-sheet', 'offers-parent', 'offers-schedule') },
  { title: 'Ideas from youth', steps: pick('event-suggest', 'event-suggest-answer') },
  { title: 'Meeting night', steps: pick('roll-take', 'roll-hours') },
  { title: 'Camps', steps: pick('roll-emergency', 'roll-print') },
  { title: 'Badges', steps: pick('badge-ready', 'badge-sign', 'badge-hide') },
  { title: 'People', steps: pick('patrol-move', 'member-edit', 'family-edit', 'reach-me') },
  { title: 'Messages', steps: pick('msg-ask', 'msg-team', 'msg-send') },
  { title: 'Money', steps: pick('money-pay', 'money-etransfer', 'money-wallet', 'money-receipt') },
  { title: 'Gear', steps: pick('gear-seacan', 'badge-box') },
]

/** A stop on a tour: a step, with words of its own where the tour tells it differently. */
const stop = (k: Key, title?: string, how?: string): Step => ({ ...S[k], ...(title ? { title } : {}), ...(how ? { how } : {}) })
export interface Tour { id: string; title: string; about: string; stops: Step[] }
export const TOURS: Tour[] = [
  { id: 'bottle-drive', title: 'A bottle drive, from offers to schedule', about: 'A family says which shifts it could do, a Scouter sets the schedule, and the family sees what it was given.', stops: [
    stop('offers-parent', 'The family offers', 'Open a shift on the bottle drive and say your youth could do it. Do the same on two or three more: nothing is promised yet.'),
    stop('offers-schedule', 'The Scouter sets the schedule', 'Press “Suggest a schedule”. Move someone by hand if you like, then press “Send the schedule”.'),
    stop('offers-parent', 'The family sees its shifts', 'The same sheet as the family sees it now: the shifts your youth was given, and the places still open to take.'),
  ] },
  { id: 'meeting-night', title: 'A meeting night', about: 'Attendance at the door, what it adds up to, and a badge signed off and handed out.', stops: [
    stop('roll-take', 'Who is here?', 'A meeting is on now, so attendance is at the top of the home page. Tap a few names as people arrive.'),
    stop('roll-hours', 'What it adds up to'),
    stop('badge-sign'),
    stop('badge-box'),
  ] },
  { id: 'camp', title: 'Getting ready for camp', about: 'A family pays for the camp, the payment is confirmed, and the papers for the weekend are printed.', stops: [
    stop('money-pay', 'The family sees what is owing'),
    stop('money-etransfer', 'The Scouter confirms the payment'),
    stop('roll-emergency', 'The emergency list'),
    stop('roll-print', 'The list for the door'),
  ] },
  { id: 'question', title: 'A question from a family', about: 'A parent writes to the Scouter team, a Scouter answers, and a message goes out to a patrol.', stops: [
    stop('msg-ask', 'The parent asks'),
    stop('msg-team', 'A Scouter answers'),
    stop('msg-send', 'A message to the patrol'),
  ] },
]

/** The stand-in a step is tried as. Without one named, the tester's own sign-in. */
const standIn = (s: Step, d: Demo) => (s.as ? { 'Senior Scouter': 'leader', Scouter: 'leader-basic', Parent: d.family ? `family:${d.family}` : '', Youth: d.youth ? `youth:${d.youth}` : '' }[s.as] : '')
function where(s: Step, d: Demo) {
  if (s.thread && d.thread) return `/inbox/${d.thread}`
  if (s.proposal && d.proposal) return `/suggestions/${d.proposal}`
  if (s.who && d.youth) return `/members/${d.youth}`
  if (s.at && d[s.at]) return `/events/${d[s.at]}${s.on ?? ''}`
  if (s.on !== undefined && d.camp) return `/events/${d.camp}${s.on}`
  return s.to
}
export const NO_STAND_IN = 'The demo has no family or youth to try this as. Reset the demo and try again.'
export const seenAs = (as: As) => (as === 'Youth' ? 'a youth' : `a ${as}`)
/** Sets a step up and goes to it. Throws when it cannot. */
export async function openStep(s: Step, session: ReturnType<typeof useSession>, router: Router) {
  const d = await api.demoReady()
  const key = standIn(s, d)
  if (s.as && !key) throw new Error(NO_STAND_IN)
  // The demo is in the Scouts section.
  localStorage.setItem(SECTION, String(SCOUTS_SECTION))
  if (key) localStorage.setItem(VIEW_AS, key)
  else localStorage.removeItem(VIEW_AS)
  await session.load()
  await router.push(where(s, d))
}

// The tour being taken, kept for the tab so a reload stays on it.
const KEPT = 'tracker.tour'
function kept(): { id: string; at: number } {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null') as { id?: unknown; at?: unknown } | null
    const t = TOURS.find((x) => x.id === k?.id)
    if (t && typeof k?.at === 'number' && k.at >= 0 && k.at < t.stops.length) return { id: t.id, at: k.at }
  } catch { /* not kept, or not readable */ }
  return { id: '', at: 0 }
}
export const touring = reactive(kept())
export function setTour(id: string, at = 0) {
  touring.id = id; touring.at = at
  if (id) sessionStorage.setItem(KEPT, JSON.stringify({ id, at }))
  else sessionStorage.removeItem(KEPT)
}
