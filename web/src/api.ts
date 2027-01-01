// Calls to the server. Its answers have the shapes in the shared package.
import type { ShiftsSent, EtransferWaiting, PayWays, PaymentAccount, PaymentAccountInput, SquareCheck, Demo, TryIt, Seacan, SeacanOutInput, PatrolBoard, ScouterLevel, ReceiptGuess, ReceiptReading, BankImportInput, BankPreview, Books, BudgetInput, LedgerInput, CampfireInput, ChangeLog, IdeaInput, Planning, TaskInput, ImportsSummary, ServicePins, PushState, PushSubscribeInput, UniformSizes, Waitlist, WaitlistInput, WallChart, Shifts, ShiftsInput, EventShareInput, EventKindDefault, EventKindDefaultInput, RollEvent, RollNow, Readiness, MyScoutsStart, MyScoutsState, ImportRetry, ImportStart, ImportState, Fundraiser, FundraiserInput, MemberRecord, Records, EquipmentInput, Proposal, ProposalDecision, ProposalInput, CampBlockInput, CampListsInput, CampPlan, EventPlanInput, Hospitals, Directions, RiskList, EventRisk, Documents, DocumentsInput, GroupOverview, Incidents, IncidentInput, MemberNote, RollOverInput, MemberList, MemberListInput, MessageTemplate, MessageTemplateInput, AwardReport, MoneyReport, TallyReport, HeldInput, Qualifications, QualificationTypeInput, EventFileInput, EventFiles, FileAudience, HandOutInput, Inventory, StockInput, AttendanceReport, EmergencyList, WireItem, FamilyDetailsInput, PersonInput, PersonRow, Home, ReplyInput, ThreadDetail, ThreadInput, ThreadSummary, TroopDetails, Audience, ContactChoice, ContactChoiceInput, MessageDetail, MessageInput, MessagePreview, MessageSummary, MessagingState, Personas, ConsentInput, ConsentList, ConsentView, ActivityFormInput, ActivityFormView, DecisionInput, FormSummary, AnswerInput, AwardInput, Balance, EventFees, MemberFees, PaymentInput, EventDetail, EventInput, EventSignoffInput, EventSignoffs, EventSummary, BadgeDetail, BadgeSummary, MarkInput, MemberBadge, MemberProgress, TallyInput, Health, Me, MemberDetail, MemberInput, MemberSummary, Patrol, SendingSetup, TwilioInput, SendGridInput, SendingResult, SendingTry, MemberAccess, OwnAccessInput, FamilyAccessInput } from 'shared'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** Testing: the stand-in the pages are seen as (DevSwitcher.vue); the server ignores it unless allowed. */
export const VIEW_AS = 'tracker.viewAs'
/** The section being looked at, for those who may look at more than one; the server ignores one that is not allowed. */
export const SECTION = 'tracker.section'
/** Asks an adult for their name when their own record is first made: '' when none is needed, null when they give up. Set by the app. */
let selfNamer: (() => Promise<string | null>) | null = null
export const setSelfNamer = (f: () => Promise<string | null>) => { selfNamer = f }

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: { accept: 'application/json', ...viewAsHeader(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  followSection(res)
  const answer = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, answer?.error ?? `HTTP ${res.status}`)
  return answer as T
}

/** What was asked for belongs to another of this person's sections: the server answered as that section, and the pages follow it there. */
let followed: (section: number) => void = () => {}
export const onSectionFollowed = (then: (section: number) => void) => { followed = then }
function followSection(res: Response) {
  const to = res.headers.get('x-section')
  if (!to || to === localStorage.getItem(SECTION)) return
  localStorage.setItem(SECTION, to)
  followed(Number(to))
}

function viewAsHeader(): Record<string, string> {
  const key = localStorage.getItem(VIEW_AS)
  const section = localStorage.getItem(SECTION)
  return { ...(key ? { 'x-view-as': key } : {}), ...(section ? { 'x-section': section } : {}) }
}

export const api = {
  people: () => call<PersonRow[]>('GET', 'people'),
  familiesWithoutSignIn: () => call<{ email: string; youth: string[] }[]>('GET', 'people/families'),
  addPerson: (input: PersonInput) => call<PersonRow>('POST', 'people', input),
  savePerson: (id: number, input: PersonInput) => call<PersonRow>('PUT', `people/${id}`, input),
  home: () => call<Home>('GET', 'home'),
  threads: () => call<ThreadSummary[]>('GET', 'threads'),
  thread: (id: number) => call<ThreadDetail>('GET', `threads/${id}`),
  startThread: (input: ThreadInput) => call<ThreadDetail>('POST', 'threads', input),
  replyThread: (id: number, input: ReplyInput) => call<ThreadDetail>('POST', `threads/${id}/replies`, input),
  closeThread: (id: number) => call<ThreadDetail>('POST', `threads/${id}/close`),
  troop: () => call<TroopDetails>('GET', 'troop'),
  saveTroop: (input: TroopDetails) => call<TroopDetails>('PUT', 'troop', input),
  access: (id: number) => call<MemberAccess>('GET', `members/${id}/access`),
  saveOwnAccess: (id: number, input: OwnAccessInput) => call<MemberAccess>('PUT', `members/${id}/access/own`, input),
  saveFamilyAccess: (id: number, input: FamilyAccessInput) => call<MemberAccess>('PUT', `members/${id}/access/family`, input),
  removeFamilyAccess: (id: number, email: string) => call<MemberAccess>('DELETE', `members/${id}/access/family?email=${encodeURIComponent(email)}`),
  importsSummary: () => call<ImportsSummary>('GET', 'it/imports'),
  sendingSetup: () => call<SendingSetup>('GET', 'it/sending'),
  importState: () => call<ImportState>('GET', 'it/import/scoutstracker'),
  importStart: (input: ImportStart) => call<ImportState>('POST', 'it/import/scoutstracker', input),
  importRetry: (input: ImportRetry) => call<ImportState>('POST', 'it/import/scoutstracker/retry', input),
  importLoad: () => call<ImportState>('POST', 'it/import/scoutstracker/load'),
  importDiscard: () => call<ImportState>('DELETE', 'it/import/scoutstracker'),
  rollNow: () => call<RollNow>('GET', 'roll/now'),
  here: (eventId: number, memberId: number, here: boolean, left?: boolean, at?: string) => call<null>('PUT', `events/${eventId}/attendance/${memberId}`, { here, ...(left === undefined ? {} : { left }), ...(at ? { at } : {}) }),
  /** The calendar as a file, fetched here (not by a link) so it is for the section in view. */
  calendarFile: async (all: boolean) => { const res = await fetch(`/api/calendar.ics${all ? '?all=true' : ''}`, { headers: viewAsHeader() }); if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`); return res.blob() },
  books: (year?: string) => call<Books>('GET', `books${year ? `?year=${year}` : ''}`),
  addEntry: (input: LedgerInput) => call<{ id: number; books: Books }>('POST', 'books/entries', input),
  saveEntry: (id: number, input: LedgerInput) => call<Books>('PUT', `books/entries/${id}`, input),
  removeEntry: (id: number) => call<Books>('DELETE', `books/entries/${id}`),
  putReceipt: async (id: number, file: File): Promise<Books> => {
    const res = await fetch(`/api/books/entries/${id}/receipt?${new URLSearchParams({ name: file.name })}`, { method: 'PUT', headers: { accept: 'application/json', 'content-type': 'application/octet-stream', ...viewAsHeader() }, body: file })
    const answer = await res.json().catch(() => null)
    if (!res.ok) throw new ApiError(res.status, answer?.error ?? (res.status === 413 ? 'That file is too large.' : `HTTP ${res.status}`))
    return answer as Books
  },
  readReceipt: async (file: File): Promise<ReceiptGuess | null> => {
    const res = await fetch('/api/books/receipt/read', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/octet-stream', ...viewAsHeader() }, body: file }).catch(() => null)
    return res?.ok ? ((await res.json().catch(() => null)) as ReceiptGuess | null) : null
  },
  scouterLevel: () => call<ScouterLevel>('GET', 'it/scouter'),
  setScouterLevel: (permissions: string[]) => call<ScouterLevel>('PUT', 'it/scouter', { permissions }),
  receiptReading: () => call<ReceiptReading>('GET', 'it/receipts'),
  setReceiptReading: (on: boolean) => call<ReceiptReading>('PUT', 'it/receipts', { on }),
  saveBudget: (input: BudgetInput) => call<Books>('PUT', 'books/budget', input),
  bankPreview: (csv: string) => call<BankPreview>('POST', 'books/bank/preview', { csv }),
  bankImport: (input: BankImportInput) => call<{ added: number; matched: number; books: Books }>('POST', 'books/bank/import', input),
  planning: () => call<Planning>('GET', 'planning'),
  saveTask: (id: number | null, input: TaskInput) => call<Planning>(id ? 'PUT' : 'POST', id ? `tasks/${id}` : 'tasks', input),
  removeTask: (id: number) => call<Planning>('DELETE', `tasks/${id}`),
  saveIdea: (id: number | null, input: IdeaInput) => call<Planning>(id ? 'PUT' : 'POST', id ? `ideas/${id}` : 'ideas', input),
  removeIdea: (id: number) => call<Planning>('DELETE', `ideas/${id}`),
  saveCampfire: (id: number | null, input: CampfireInput) => call<Planning>(id ? 'PUT' : 'POST', id ? `campfires/${id}` : 'campfires', input),
  removeCampfire: (id: number) => call<Planning>('DELETE', `campfires/${id}`),
  changeLog: (opts: { before?: number; q?: string; views?: boolean }) => call<ChangeLog>('GET', `changelog?${new URLSearchParams(Object.entries(opts).filter(([, v]) => v !== undefined && v !== '' && v !== false).map(([k, v]) => [k, String(v)])).toString()}`),
  servicePins: () => call<ServicePins>('GET', 'reports/pins'),
  giveServicePin: (memberId: number, years: number) => call<ServicePins>('POST', 'reports/pins', { memberId, years }),
  /** A file from the server, fetched here so that it is asked for as the signed-in person. */
  file: async (path: string): Promise<Blob> => {
    const res = await fetch(`/api/${path}`, { headers: viewAsHeader() })
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`)
    return res.blob()
  },
  push: () => call<PushState>('GET', 'push'),
  pushSubscribe: (input: PushSubscribeInput) => call<PushState>('POST', 'push', input),
  pushRemove: (endpoint: string) => call<PushState>('POST', 'push/remove', { endpoint }),
  pushTest: () => call<PushState>('POST', 'push/test'),
  uniformSizes: () => call<UniformSizes>('GET', 'reports/uniforms'),
  waitlist: () => call<Waitlist>('GET', 'waitlist'),
  addWaiting: (input: WaitlistInput) => call<Waitlist>('POST', 'waitlist', input),
  saveWaiting: (id: number, input: WaitlistInput) => call<Waitlist>('PUT', `waitlist/${id}`, input),
  removeWaiting: (id: number) => call<Waitlist>('DELETE', `waitlist/${id}`),
  joinWaiting: (id: number) => call<{ memberId: number }>('POST', `waitlist/${id}/join`),
  wallChart: () => call<WallChart>('GET', 'reports/wallchart'),
  awardMany: (input: HandOutInput) => call<Inventory>('POST', 'inventory/award', input),
  shifts: (eventId: number) => call<Shifts>('GET', `events/${eventId}/shifts`),
  eventDefaults: () => call<EventKindDefault[]>('GET', 'event-defaults'),
  saveEventDefault: (input: EventKindDefaultInput) => call<EventKindDefault[]>('PUT', 'event-defaults', input),
  allSections: () => call<{ id: number; name: string }[]>('GET', 'sections'),
  shareEvent: (id: number, input: EventShareInput) => call<{ sent: string[]; held: string[] }>('POST', `events/${id}/share`, input),
  saveShifts: (eventId: number, input: ShiftsInput) => call<Shifts>('PUT', `events/${eventId}/shifts`, input),
  shiftAssign: (eventId: number, shiftId: number, memberId: number, on: boolean) => call<Shifts>('PUT', `events/${eventId}/shifts/${shiftId}/assign/${memberId}`, { on }),
  shiftsSuggest: (eventId: number) => call<Shifts>('POST', `events/${eventId}/shifts/suggest`),
  shiftsClear: (eventId: number) => call<Shifts>('POST', `events/${eventId}/shifts/clear`),
  shiftsSend: (eventId: number) => call<ShiftsSent>('POST', `events/${eventId}/shifts/publish`),
  /** The signed-in adult's own record: memberId 0 in a list stands for it until it is made. */
  myRecord: async () => {
    // A sign-in that only says whose parent they are is asked for a name first.
    const name = selfNamer ? await selfNamer() : ''
    if (name === null) throw new ApiError(400, 'Your name is needed to answer for yourself.')
    return call<{ memberId: number }>('POST', 'me/record', name ? { name } : {})
  },
  shiftSignup: async (eventId: number, shiftId: number, memberId: number, on: boolean, note?: string) => call<Shifts>('PUT', `events/${eventId}/shifts/${shiftId}/members/${memberId || (await api.myRecord()).memberId}`, { on, ...(note !== undefined ? { note } : {}) }),
  door: (eventId: number) => call<RollEvent>('GET', `events/${eventId}/door`),
  rollDone: (eventId: number) => call<null>('POST', `events/${eventId}/roll/done`),
  readiness: () => call<Readiness>('GET', 'reports/readiness'),
  myScoutsState: () => call<MyScoutsState>('GET', 'it/import/myscouts'),
  myScoutsStart: (input: MyScoutsStart) => call<MyScoutsState>('POST', 'it/import/myscouts', input),
  myScoutsLoad: () => call<MyScoutsState>('POST', 'it/import/myscouts/load'),
  myScoutsRunSaved: () => call<MyScoutsState>('POST', 'it/import/myscouts/saved/run'),
  myScoutsForget: (id: number) => call<MyScoutsState>('DELETE', `it/import/myscouts/saved/${id}`),
  myScoutsDiscard: () => call<MyScoutsState>('DELETE', 'it/import/myscouts'),
  myScoutsDecide: (id: number, action: 'inactive' | 'add' | 'leave') => call<MyScoutsState>('POST', `it/import/myscouts/decisions/${id}`, { action }),
  myScoutsRemoveScan: (id: string) => call<MyScoutsState>('DELETE', `it/import/myscouts/scans/${encodeURIComponent(id)}`),
  saveSending: (input: import('shared').SendingInput) => call<SendingSetup>('PUT', 'it/sending', input),
  releaseSending: () => call<SendingSetup>('POST', 'it/sending/release'),
  checkSending: (provider: 'twilio' | 'sendgrid' | 'amazon') => call<SendingResult>('POST', `it/sending/check/${provider}`),
  trySending: (input: SendingTry) => call<SendingResult>('POST', 'it/sending/try', input),
  retrySending: () => call<SendingSetup>('POST', 'it/sending/retry'),
  testCentre: () => call<WireItem[]>('GET', 'test-centre'),
  testReply: (id: number, body: string) => call<{ did: string; threadId: number | null }>('POST', `test-centre/${id}/reply`, { body }),
  clearTestCentre: (all = false) => call<null>('DELETE', `test-centre${all ? '?all=1' : ''}`),
  memberNotes: (id: number) => call<MemberNote[]>('GET', `members/${id}/notes`),
  addMemberNote: (id: number, body: string) => call<MemberNote[]>('POST', `members/${id}/notes`, { body }),
  removeMemberNote: (id: number, noteId: number) => call<MemberNote[]>('DELETE', `members/${id}/notes/${noteId}`),
  setPhoto: async (id: number, picture: Blob): Promise<void> => {
    const res = await fetch(`/api/members/${id}/photo`, { method: 'PUT', headers: { accept: 'application/json', 'content-type': 'application/octet-stream', ...viewAsHeader() }, body: picture })
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`)
  },
  removePhoto: (id: number) => call<null>('DELETE', `members/${id}/photo`),
  rollOver: (input: RollOverInput) => call<{ changed: number }>('POST', 'rollover', input),
  lists: () => call<MemberList[]>('GET', 'lists'),
  saveList: (input: MemberListInput) => call<MemberList[]>('POST', 'lists', input),
  removeList: (id: number) => call<MemberList[]>('DELETE', `lists/${id}`),
  templates: () => call<MessageTemplate[]>('GET', 'templates'),
  saveTemplate: (input: MessageTemplateInput) => call<MessageTemplate[]>('POST', 'templates', input),
  removeTemplate: (id: number) => call<MessageTemplate[]>('DELETE', `templates/${id}`),
  messaging: () => call<MessagingState>('GET', 'messaging'),
  studioOn: () => call<{ on: boolean }>('GET', 'studio'),
  contact: () => call<ContactChoice>('GET', 'contact'),
  saveContact: (input: ContactChoiceInput) => call<ContactChoice>('PUT', 'contact', input),
  previewMessage: (audience: Audience) => call<MessagePreview>('POST', 'messages/preview', audience),
  sendMessage: (input: MessageInput) => call<{ id: number }>('POST', 'messages', input),
  messages: () => call<MessageSummary[]>('GET', 'messages'),
  message: (id: number) => call<MessageDetail>('GET', `messages/${id}`),
  viewAs: () => call<Personas>('GET', 'view-as'),
  health: () => call<Health>('GET', 'health'),
  me: () => call<Me>('GET', 'me'),
  patrols: () => call<Patrol[]>('GET', 'patrols'),
  patrolBoard: () => call<PatrolBoard>('GET', 'patrols/board'),
  addPatrol: (name: string) => call<Patrol>('POST', 'patrols', { name }),
  renamePatrol: (id: number, name: string) => call<Patrol>('PUT', `patrols/${id}`, { name }),
  removePatrol: (id: number) => call<null>('DELETE', `patrols/${id}`),
  setPatrol: (patrolId: number, memberId: number) => call<null>('PUT', `patrols/${patrolId}/members/${memberId}`),
  clearPatrol: (memberId: number) => call<null>('DELETE', `members/${memberId}/patrol`),
  members: () => call<MemberSummary[]>('GET', 'members'),
  member: (id: number) => call<MemberDetail>('GET', `members/${id}`),
  addToSection: (id: number, sectionId: number) => call<NonNullable<MemberDetail['stays']>>('PUT', `members/${id}/sections/${sectionId}`),
  removeFromSection: (id: number, sectionId: number) => call<NonNullable<MemberDetail['stays']>>('DELETE', `members/${id}/sections/${sectionId}`),
  addMember: (input: MemberInput) => call<MemberDetail>('POST', 'members', input),
  saveFamilyDetails: (id: number, input: FamilyDetailsInput) => call<MemberDetail>('PUT', `members/${id}/family-details`, input),
  saveMember: (id: number, input: MemberInput) => call<MemberDetail>('PUT', `members/${id}`, input),
  badges: () => call<BadgeSummary[]>('GET', 'badges'),
  hiddenBadges: () => call<BadgeSummary[]>('GET', 'badges?hidden=true'),
  hideBadges: (ids: string[], hidden: boolean) => call<null>('PUT', 'badges/hidden', { ids, hidden }),
  addBadge: (input: import('shared').TroopBadgeInput) => call<{ id: string }>('POST', 'badges', input),
  saveBadge: (id: string, input: import('shared').TroopBadgeInput) => call<{ id: string }>('PUT', `badges/${encodeURIComponent(id)}`, input),
  setBadgePicture: async (id: string, picture: Blob): Promise<void> => {
    const res = await fetch(`/api/badges/${encodeURIComponent(id)}/image`, { method: 'PUT', headers: { accept: 'application/json', 'content-type': 'application/octet-stream', ...viewAsHeader() }, body: picture })
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The picture was not saved (${res.status}).`)
  },
  events: (all = false) => call<EventSummary[]>('GET', all ? 'events?all=true' : 'events'),
  birthdays: () => call<import('shared').Birthday[]>('GET', 'birthdays'),
  eventFiles: (id: number) => call<EventFiles>('GET', `events/${id}/files`),
  saveEventFile: (id: number, fileId: number, input: EventFileInput) => call<EventFiles>('PUT', `events/${id}/files/${fileId}`, input),
  removeEventFile: (id: number, fileId: number) => call<EventFiles>('DELETE', `events/${id}/files/${fileId}`),
  /** The file goes as its own bytes, not as JSON. */
  addEventFile: async (id: number, file: File, audience: FileAudience): Promise<EventFiles> => {
    const res = await fetch(`/api/events/${id}/files?name=${encodeURIComponent(file.name)}&audience=${audience}`, {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/octet-stream', ...viewAsHeader() }, body: file,
    })
    const answer = await res.json().catch(() => null)
    if (!res.ok) throw new ApiError(res.status, answer?.error ?? (res.status === 413 ? 'That file is too large.' : `HTTP ${res.status}`))
    return answer as EventFiles
  },
  qualifications: () => call<Qualifications>('GET', 'qualifications'),
  group: () => call<GroupOverview>('GET', 'group'),
  incidents: () => call<Incidents>('GET', 'incidents'),
  addIncident: (input: IncidentInput) => call<Incidents>('POST', 'incidents', input),
  reviewIncident: (id: number, note: string) => call<Incidents>('PUT', `incidents/${id}/review`, { note }),
  addQualificationType: (input: QualificationTypeInput) => call<Qualifications>('POST', 'qualifications', input),
  saveQualificationType: (id: number, input: QualificationTypeInput) => call<Qualifications>('PUT', `qualifications/${id}`, input),
  saveHeld: (memberId: number, qualificationId: number, input: HeldInput) => call<Qualifications>('PUT', `members/${memberId}/qualifications/${qualificationId}`, input),
  removeHeld: (memberId: number, qualificationId: number) => call<Qualifications>('DELETE', `members/${memberId}/qualifications/${qualificationId}`),
  inventory: () => call<Inventory>('GET', 'inventory'),
  countStock: (badgeId: string, input: StockInput) => call<Inventory>('PUT', `inventory/${badgeId}`, input),
  handOut: (input: HandOutInput) => call<Inventory>('POST', 'inventory/hand-out', input),
  takeBack: (memberId: number, badgeId: string) => call<Inventory>('POST', 'inventory/take-back', { memberId, badgeId }),
  tallyReport: (from: string, to: string, requirement?: string) => call<TallyReport>('GET', `reports/tallies?from=${from}&to=${to}${requirement ? `&requirement=${encodeURIComponent(requirement)}` : ''}`),
  awardReport: (from: string, to: string) => call<AwardReport>('GET', `reports/awards?from=${from}&to=${to}`),
  moneyReport: (from: string, to: string) => call<MoneyReport>('GET', `reports/money?from=${from}&to=${to}`),
  emergencyList: (id: number) => call<EmergencyList>('GET', `events/${id}/emergency-list`),
  /** The emergency response plan as a PDF, to save or print. */
  emergencyPlan: async (id: number, contacts = true): Promise<Blob> => {
    const res = await fetch(`/api/events/${id}/emergency-plan.pdf${contacts ? '' : '?contacts=false'}`, { headers: viewAsHeader() })
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`)
    return res.blob()
  },
  hospitals: (near: string | { lat: number; lon: number }) => call<Hospitals>('GET', typeof near === 'string' ? `hospitals?near=${encodeURIComponent(near)}` : `hospitals?lat=${near.lat}&lon=${near.lon}`),
  directions: (from: { lat: number; lon: number }, to: { lat: number; lon: number }) => call<Directions>('GET', `directions?fromLat=${from.lat}&fromLon=${from.lon}&toLat=${to.lat}&toLon=${to.lon}`),
  risks: () => call<RiskList>('GET', 'risks'),
  saveRisks: (risks: EventRisk[]) => call<RiskList>('PUT', 'it/risks', { risks }),
  documents: () => call<Documents>('GET', 'it/documents'),
  saveDocuments: (input: DocumentsInput) => call<Documents>('PUT', 'it/documents', input),
  setLogo: async (picture: File): Promise<void> => {
    const res = await fetch('/api/it/logo', { method: 'PUT', headers: { accept: 'application/json', 'content-type': 'application/octet-stream', ...viewAsHeader() }, body: picture })
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.error ?? (res.status === 413 ? 'That picture is larger than 1 MB.' : `HTTP ${res.status}`))
  },
  removeLogo: () => call<null>('DELETE', 'it/logo'),
  attendanceReport: (from: string, to: string) => call<AttendanceReport>('GET', `reports/attendance?from=${from}&to=${to}`),
  event: (id: number) => call<EventDetail>('GET', `events/${id}`),
  addEvent: (input: EventInput) => call<{ id: number; made: number }>('POST', 'events', input),
  saveTroopReview: (id: number, text: string) => call<null>('PUT', `events/${id}/review`, { text }),
  saveScoutReview: (id: number, memberId: number, input: import('shared').ScoutReviewInput) => call<null>('PUT', `events/${id}/reviews/${memberId}`, input),
  seasonReport: (from: string, to: string) => call<import('shared').SeasonReport>('GET', `reports/season?from=${from}&to=${to}`),
  saveEvent: (id: number, input: EventInput, following = false) => call<{ id: number }>('PUT', `events/${id}${following ? '?scope=following' : ''}`, input),
  savePlan: (id: number, input: EventPlanInput) => call<{ id: number }>('PUT', `events/${id}/plan`, input),
  proposals: () => call<Proposal[]>('GET', 'proposals'),
  proposal: (id: number) => call<Proposal>('GET', `proposals/${id}`),
  addProposal: (input: ProposalInput) => call<{ id: number }>('POST', 'proposals', input),
  saveProposal: (id: number, input: ProposalInput) => call<{ id: number }>('PUT', `proposals/${id}`, input),
  dropProposal: (id: number) => call<null>('DELETE', `proposals/${id}`),
  decideProposal: (id: number, input: ProposalDecision) => call<{ id: number; eventId: number | null }>('POST', `proposals/${id}/decision`, input),
  camp: (id: number) => call<CampPlan>('GET', `events/${id}/camp`),
  addCampBlock: (id: number, input: CampBlockInput) => call<{ id: number }>('POST', `events/${id}/camp/blocks`, input),
  saveCampBlock: (id: number, blockId: number, input: CampBlockInput) => call<{ id: number }>('PUT', `events/${id}/camp/blocks/${blockId}`, input),
  dropCampBlock: (id: number, blockId: number) => call<null>('DELETE', `events/${id}/camp/blocks/${blockId}`),
  acceptCampBlock: (id: number, blockId: number) => call<{ id: number }>('POST', `events/${id}/camp/blocks/${blockId}/accept`),
  saveCampLists: (id: number, input: CampListsInput) => call<{ id: number }>('PUT', `events/${id}/camp/lists`, input),
  copyCamp: (id: number, from: number) => call<{ id: number }>('POST', `events/${id}/camp/copy`, { from }),
  removeEvent: (id: number, following = false) => call<null>('DELETE', `events/${id}${following ? '?scope=following' : ''}`),
  answer: async (id: number, memberId: number, input: AnswerInput) => call<null>('PUT', `events/${id}/answers/${memberId || (await api.myRecord()).memberId}`, input),
  roll: (id: number) => call<{ memberId: number; firstName: string; lastName: string; kind: string; answer: string | null; attended: boolean }[]>('GET', `events/${id}/roll`),
  eventSignoffs: (id: number) => call<EventSignoffs>('GET', `events/${id}/signoffs`),
  signOffEvent: (id: number, input: EventSignoffInput) => call<{ signed: number; already: number }>('POST', `events/${id}/signoffs`, input),
  memberFees: (id: number) => call<MemberFees>('GET', `members/${id}/fees`),
  eventFees: (id: number) => call<EventFees>('GET', `events/${id}/fees`),
  balances: () => call<Balance[]>('GET', 'fees'),
  fundraisers: () => call<Fundraiser[]>('GET', 'fundraisers'),
  shareFundraiser: (input: FundraiserInput) => call<Fundraiser[]>('POST', 'fundraisers', input),
  undoFundraiser: (id: number) => call<Fundraiser[]>('DELETE', `fundraisers/${id}`),
  memberRecord: (id: number, from?: string, to?: string) => call<MemberRecord>('GET', `members/${id}/record${from && to ? `?from=${from}&to=${to}` : ''}`),
  records: () => call<Records>('GET', 'records'),
  fileRecord: async (file: File, about: { title: string; kind: string; onDay: string; audience: string }): Promise<Records> => {
    const q = new URLSearchParams({ name: file.name, ...about })
    const res = await fetch(`/api/records?${q}`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/octet-stream', ...viewAsHeader() }, body: file })
    const answer = await res.json().catch(() => null)
    if (!res.ok) throw new ApiError(res.status, answer?.error ?? (res.status === 413 ? 'That file is too large.' : `HTTP ${res.status}`))
    return answer as Records
  },
  removeRecord: (id: number) => call<Records>('DELETE', `records/${id}`),
  addEquipment: (input: EquipmentInput) => call<Records>('POST', 'equipment', input),
  saveEquipment: (id: number, input: EquipmentInput) => call<Records>('PUT', `equipment/${id}`, input),
  removeEquipment: (id: number) => call<Records>('DELETE', `equipment/${id}`),
  shareEquipment: (id: number, on: boolean) => call<Records>('PUT', `equipment/${id}/seacan`, { in: on }),
  payWays: (memberId: number) => call<PayWays>('GET', `members/${memberId}/pay`),
  payByCard: (memberId: number, coverFee: boolean) => call<{ url: string }>('POST', `members/${memberId}/pay/card`, { coverFee }),
  etransferSent: (memberId: number) => call<PayWays>('POST', `members/${memberId}/pay/etransfer`),
  etransfersWaiting: () => call<EtransferWaiting[]>('GET', 'pay/etransfers'),
  settleEtransfer: (id: number, received: boolean) => call<{ ok: boolean }>('POST', `pay/etransfers/${id}`, { received }),
  paymentAccounts: () => call<PaymentAccount[]>('GET', 'it/payments'),
  savePaymentAccount: (section: number, input: PaymentAccountInput) => call<PaymentAccount[]>('PUT', `it/payments/${section}`, input),
  checkSquare: (section: number, env: 'production' | 'sandbox', token: string) => call<SquareCheck>('POST', `it/payments/${section}/check`, { env, token }),
  demo: () => call<Demo>('GET', 'demo'),
  resetDemo: () => call<Demo>('POST', 'demo/reset'),
  demoReady: () => call<Demo>('POST', 'demo/ready'),
  tryIt: () => call<TryIt>('GET', 'try-it'),
  seacan: () => call<Seacan>('GET', 'seacan'),
  addSeacan: (input: EquipmentInput) => call<Seacan>('POST', 'seacan', input),
  saveSeacan: (id: number, input: EquipmentInput) => call<Seacan>('PUT', `seacan/${id}`, input),
  removeSeacan: (id: number) => call<Seacan>('DELETE', `seacan/${id}`),
  seacanOut: (id: number, input: SeacanOutInput) => call<Seacan>('POST', `seacan/${id}/out`, input),
  seacanIn: (loanId: number, note: string) => call<Seacan>('POST', `seacan/loans/${loanId}/in`, { note }),
  addPayment: (input: PaymentInput) => call<{ id: number }>('POST', 'payments', input),
  removePayment: (id: number) => call<null>('DELETE', `payments/${id}`),
  setPrice: (eventId: number, memberId: number, cents: number) => call<null>('PUT', `events/${eventId}/prices/${memberId}`, { cents }),
  resetPrice: (eventId: number, memberId: number) => call<null>('DELETE', `events/${eventId}/prices/${memberId}`),
  form: (eventId: number) => call<ActivityFormView>('GET', `events/${eventId}/form`),
  saveForm: (eventId: number, input: ActivityFormInput) => call<ActivityFormView>('PUT', `events/${eventId}/form`, input),
  submitForm: (eventId: number) => call<ActivityFormView>('POST', `events/${eventId}/form/submit`),
  decideForm: (eventId: number, input: DecisionInput) => call<ActivityFormView>('POST', `events/${eventId}/form/decision`, input),
  forms: (status?: string) => call<FormSummary[]>('GET', status ? `forms?status=${status}` : 'forms'),
  consents: (eventId: number) => call<ConsentList>('GET', `events/${eventId}/consent`),
  consent: (eventId: number, memberId: number) => call<ConsentView>('GET', `events/${eventId}/consent/${memberId}`),
  signConsent: (eventId: number, memberId: number, input: ConsentInput) => call<null>('PUT', `events/${eventId}/consent/${memberId}`, input),
  attendance: (id: number, memberIds: number[]) => call<null>('PUT', `events/${id}/attendance`, { memberIds }),
  progress: (id: number) => call<MemberProgress>('GET', `members/${id}/progress`),
  memberBadge: (id: number, badgeId: string) => call<MemberBadge>('GET', `members/${id}/badges/${encodeURIComponent(badgeId)}`),
  mark: (id: number, requirementId: string, input: MarkInput) => call<MemberBadge>('PUT', `members/${id}/requirements/${encodeURIComponent(requirementId)}`, input),
  unmark: (id: number, requirementId: string) => call<MemberBadge>('DELETE', `members/${id}/requirements/${encodeURIComponent(requirementId)}`),
  award: (id: number, badgeId: string, input: AwardInput) => call<MemberBadge>('PUT', `members/${id}/awards/${encodeURIComponent(badgeId)}`, input),
  unaward: (id: number, badgeId: string) => call<MemberBadge>('DELETE', `members/${id}/awards/${encodeURIComponent(badgeId)}`),
  addTally: (id: number, requirementId: string, input: TallyInput) => call<MemberBadge>('POST', `members/${id}/tallies/${encodeURIComponent(requirementId)}`, input),
  removeTally: (id: number, requirementId: string, entryId: number) => call<MemberBadge>('DELETE', `members/${id}/tallies/${encodeURIComponent(requirementId)}/${entryId}`),
  badge: (id: string) => call<BadgeDetail>('GET', `badges/${encodeURIComponent(id)}`),
}

/** A message for the person, whatever went wrong. */
/** What the server says in short, as a person reads it. */
const PLAIN: Record<string, string> = { 'not allowed': 'This is not open to you. If you think it should be, ask a Scouter.', 'not found': 'This is not here, or it is not for you.', 'no such event': 'This event is not here, or it is not for you.' }
export const problemText = (e: unknown) => (e instanceof ApiError ? PLAIN[e.message] ?? e.message : 'The tracker could not be reached')
