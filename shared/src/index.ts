// What the server and the pages agree on: each record's shape, checked by
// Fastify on the way in and used by Vue for its types.
import { Type, type Static } from 'typebox'

/** Whether this looks like an email address: one @, no spaces, a dot inside what follows it. Read in one pass. */
export function looksLikeEmail(s: string): boolean {
  const at = s.indexOf('@')
  if (at < 1 || s.indexOf('@', at + 1) >= 0 || /\s/.test(s)) return false
  const dot = s.lastIndexOf('.')
  return dot > at + 1 && dot < s.length - 1
}
/**
 * Text with whatever looks like a tag taken out: from each "<" to the next ">". Read once, by hand: what is kept
 * before a "<" has none in it, so nothing left behind can make a tag, and no input makes it slow.
 */
export function withoutTags(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; ) {
    const open = s.indexOf('<', i)
    if (open < 0) return out + s.slice(i)
    const close = s.indexOf('>', open)
    if (close < 0) return out + s.slice(i)
    out += s.slice(i, open)
    i = close + 1
  }
  return out
}
/**
 * Text with every stretch from a start mark to its end mark taken out (an unclosed one goes to the end). Marks in
 * lower case. through: the stretch runs on to this after the end mark (the ">" that closes "</script").
 */
export function withoutBlocks(s: string, from: string, to: string, through = ''): string {
  let out = ''
  const low = s.toLowerCase()
  for (let i = 0; i < s.length; ) {
    const open = low.indexOf(from, i)
    if (open < 0) return out + s.slice(i)
    out += s.slice(i, open)
    const close = low.indexOf(to, open + from.length)
    if (close < 0) return out
    const end = through ? low.indexOf(through, close + to.length) : close + to.length
    if (end < 0) return out
    i = end + (through ? through.length : 0)
  }
  return out
}
/** The separate switches a leader can have, as ScoutsTracker had them. */
export const PERMISSIONS = [
  'administer', // invite and remove people, change permissions
  'basic', // see everyone's basic details
  'private', // see medical and contact details
  'money', // see fees and payments
  'schedule', // run the calendar
  'badges', // update badge progress
  'messages', // send email and texts
  'it', // set up how email and texts are sent
  'tester', // use the role switcher while it is switched on (the build only)
  'senior', // a leader who is a Senior Scouter: everything a leader has
  'studio', // ask the Studio for changes to the tracker and publish them to the real one
] as const
/** Permissions that are no use without the roster: ticking one gives "basic" too. */
export const NEEDS_BASIC: readonly string[] = ['private', 'money', 'schedule', 'badges', 'messages']
export const withBasic = <T extends string>(permissions: T[]): T[] => (permissions.some((p) => NEEDS_BASIC.includes(p)) && !permissions.includes('basic' as T) ? [...permissions, 'basic' as T] : permissions)
export type Permission = (typeof PERMISSIONS)[number]
/**
 * Leaders come in two levels. A Senior Scouter (the "senior" tick) has all of these; a Scouter has the roster
 * and whichever of the rest IT setup chooses. Managing sign-ins, IT and testing are ticked for the few who need them.
 */
export const LEADER_PERMISSIONS: readonly Permission[] = ['basic', 'private', 'money', 'schedule', 'badges', 'messages']
/** What IT setup may give a Scouter, and what they have until it says otherwise. */
export const SCOUTER_CHOICES: readonly Permission[] = ['badges', 'schedule', 'messages', 'private', 'money']
export const SCOUTER_DEFAULT: readonly Permission[] = ['badges']
/** A person's permissions as they count: their own ticks, and for a leader what their level has. */
export const effective = (role: string, permissions: readonly string[], scouter: readonly string[] = SCOUTER_DEFAULT): Permission[] => {
  const level: readonly string[] = role !== 'leader' ? [] : permissions.includes('senior') ? LEADER_PERMISSIONS : ['basic', ...scouter.filter((p) => (SCOUTER_CHOICES as readonly string[]).includes(p))]
  return PERMISSIONS.filter((p) => permissions.includes(p) || level.includes(p))
}
export const ScouterLevel = Type.Object({ permissions: Type.Array(Type.String()) })
export type ScouterLevel = Static<typeof ScouterLevel>

export const Role = Type.Union([Type.Literal('leader'), Type.Literal('parent'), Type.Literal('youth'), Type.Literal('commissioner'), Type.Literal('committee')])
/** The Group Commissioner and the Group Committee: they read and approve activity forms, and see no roster. */
export const approves = (role: string | undefined): boolean => role === 'commissioner' || role === 'committee'
/** Those a permission can be given to: leaders, and the commissioner and the committee. What each may do is still their permissions. */
export const staff = (role: string | undefined): boolean => role === 'leader' || approves(role)
export type Role = Static<typeof Role>

/** One of the group's sections, with its own words: a Cub Pack has Lairs, a Scout Troop has Patrols. */
export const Section = Type.Object({ id: Type.Integer(), key: Type.String(), name: Type.String(), unit: Type.String(), youth: Type.String(), smallGroup: Type.String(), /** Its youth may suggest events. */ youthSuggest: Type.Boolean() })
export type Section = Static<typeof Section>
export const SCOUTS_SECTION = 3
export const GROUP_SECTION = 6

export const Me = Type.Object({
  id: Type.Integer(),
  email: Type.String(),
  name: Type.String(),
  role: Role,
  permissions: Type.Array(Type.String()),
  /** May name patrols and move people between them: every leader, and the youth Troop Leader. */
  arrangesPatrols: Type.Optional(Type.Boolean()),
  /** The section being looked at, and those this person may look at (more than one: a switcher is shown). */
  section: Type.Optional(Type.Integer()),
  sections: Type.Optional(Type.Array(Section)),
})
export type Me = Static<typeof Me>

/** Testing only: someone the tracker can be seen as (server/src/viewas.ts). */
export const Persona = Type.Object({ key: Type.String(), name: Type.String(), group: Type.String() })
export type Persona = Static<typeof Persona>
export const Personas = Type.Object({
  current: Type.Union([Type.Null(), Type.String()]), realName: Type.String(), personas: Type.Array(Persona),
  /** The section whose people are listed, and those it may be: any, for whoever may use the switcher. */
  section: Type.Union([Type.Null(), Type.Integer()]), sections: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String() })),
})
export type Personas = Static<typeof Personas>

export const Health = Type.Object({ ok: Type.Boolean(), database: Type.Boolean() })
export type Health = Static<typeof Health>

export const Problem = Type.Object({ error: Type.String() })
export type Problem = Static<typeof Problem>

// The roster.

export const MemberKind = Type.Union([Type.Literal('youth'), Type.Literal('leader'), Type.Literal('parent'), Type.Literal('other')])
export const MemberRole = Type.Union([Type.Literal('scout'), Type.Literal('troop_leader'), Type.Literal('friend'), Type.Literal('u18_scouter'), Type.Literal('scouter'), Type.Literal('contact_scouter'), Type.Literal('parent'), Type.Literal('other')])
export const MemberStatus = Type.Union([Type.Literal('active'), Type.Literal('unknown'), Type.Literal('moved_up'), Type.Literal('withdrawn'), Type.Literal('transferred')])
export type MemberKind = Static<typeof MemberKind>
export type MemberRole = Static<typeof MemberRole>
export type MemberStatus = Static<typeof MemberStatus>

export const ROLE_LABELS: Record<MemberRole, string> = {
  scout: 'Scout',
  troop_leader: 'Troop Leader',
  friend: 'Friend (youth)',
  u18_scouter: 'Under-18 Scouter',
  scouter: 'Scouter',
  contact_scouter: 'Contact Scouter',
  parent: 'Parent',
  other: 'Other',
}
export const STATUS_LABELS: Record<MemberStatus, string> = {
  active: 'Active',
  unknown: 'Inactive',
  moved_up: 'Moved up',
  withdrawn: 'Withdrawn',
  transferred: 'Transferred',
}

export const Patrol = Type.Object({ id: Type.Integer(), name: Type.String() })
export type Patrol = Static<typeof Patrol>
export const PatrolInput = Type.Object({ name: Type.String({ minLength: 1, maxLength: 60 }) })
export type PatrolInput = Static<typeof PatrolInput>

export const PrivateDetail = Type.Object({
  kind: Type.Union([Type.Literal('phone'), Type.Literal('address'), Type.Literal('healthnotes'), Type.Literal('allergies'), Type.Literal('diet')]),
  label: Type.String({ maxLength: 80 }),
  value: Type.String({ maxLength: 2000 }),
})
export type PrivateDetail = Static<typeof PrivateDetail>

const Day = Type.Union([Type.Null(), Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' })])

export const MemberSummary = Type.Object({
  id: Type.Integer(),
  firstName: Type.String(),
  lastName: Type.String(),
  kind: MemberKind,
  role: MemberRole,
  patrolId: Type.Union([Type.Null(), Type.Integer()]),
  status: MemberStatus,
})
export type MemberSummary = Static<typeof MemberSummary>

export const MemberEmail = Type.Object({ email: Type.String({ format: 'email', maxLength: 200 }), private: Type.Boolean() })
export type MemberEmail = Static<typeof MemberEmail>

export const MemberDetail = Type.Intersect([
  MemberSummary,
  Type.Object({
    /** This person is the youth's parent: may change contact and health details. */
    familyEdit: Type.Optional(Type.Boolean()),
    hasPhoto: Type.Optional(Type.Boolean()),
    /** May add or change the photo: a leader who administers, or the youth's parent. */
    photoEdit: Type.Optional(Type.Boolean()),
    /** A leader who may read and write notes on this member. */
    seesNotes: Type.Optional(Type.Boolean()),
    /** For those who manage the roster: each section the member is in now, the one their record sits in marked. */
    stays: Type.Optional(Type.Array(Type.Object({ sectionId: Type.Integer(), name: Type.String(), home: Type.Boolean() }))),
    birthdate: Day,
    joinedOn: Day,
    leftOn: Day,
    scoutingSince: Day,
    membershipNumber: Type.Union([Type.Null(), Type.String()]),
    /** What MyScouts said at the last import from it; null when there has been none for this member. */
    registration: Type.Union([Type.Null(), Type.Object({ status: Type.String(), year: Type.String(), renewedNextYear: Type.Union([Type.Null(), Type.Boolean()]), seenOn: Type.String() })]),
    photoConsent: Type.Boolean(),
    /** The uniform shirt they wear; empty when not said. */
    uniformSize: Type.String(),
    emails: Type.Array(MemberEmail),
    /** Null when the signed-in person may not see them. */
    privateDetails: Type.Union([Type.Null(), Type.Array(PrivateDetail)]),
  }),
])
export type MemberDetail = Static<typeof MemberDetail>

export const MemberInput = Type.Object({
  firstName: Type.String({ minLength: 1, maxLength: 80 }),
  lastName: Type.String({ maxLength: 80 }),
  kind: MemberKind,
  role: MemberRole,
  patrolId: Type.Union([Type.Null(), Type.Integer()]),
  status: MemberStatus,
  birthdate: Day,
  joinedOn: Day,
  leftOn: Day,
  scoutingSince: Day,
  membershipNumber: Type.Union([Type.Null(), Type.String({ maxLength: 40 })]),
  photoConsent: Type.Boolean(),
  /** Left out: unchanged. */
  uniformSize: Type.Optional(Type.String({ maxLength: 20 })),
  emails: Type.Array(MemberEmail, { maxItems: 10 }),
  /** Left out: unchanged. Only those who may see private details may change them. */
  privateDetails: Type.Optional(Type.Array(PrivateDetail, { maxItems: 30 })),
})
export type MemberInput = Static<typeof MemberInput>

/** What a parent may change for their own youth: contact and health details, and photo consent. */
export const FamilyDetailsInput = Type.Object({
  photoConsent: Type.Boolean(),
  uniformSize: Type.Optional(Type.String({ maxLength: 20 })),
  privateDetails: Type.Array(PrivateDetail, { maxItems: 30 }),
})
export type FamilyDetailsInput = Static<typeof FamilyDetailsInput>

export const UNIFORM_SIZES = ['Youth S', 'Youth M', 'Youth L', 'Youth XL', 'Adult S', 'Adult M', 'Adult L', 'Adult XL', 'Adult 2XL', 'Adult 3XL'] as const
/** Who wears which size of uniform shirt, for ordering. */
export const UniformSizes = Type.Object({
  sizes: Type.Array(Type.Object({ size: Type.String(), people: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), kind: Type.String() })) })),
  /** Active members with no size said. */
  unknown: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), kind: Type.String() })),
})
export type UniformSizes = Static<typeof UniformSizes>

// The books: money in and out, the budget, receipts and the bank's lines.
export const BOOK_CATEGORIES = ['Registration', 'Fees from families', 'Fundraising', 'Donations', 'Camps', 'Program supplies', 'Badges', 'Equipment', 'Hall rental', 'Training', 'Bank charges', 'Other'] as const
const InOut = Type.Union([Type.Literal('in'), Type.Literal('out')])
const BooksYear = Type.String({ pattern: '^\\d{4}-\\d{4}$' })
export const LedgerInput = Type.Object({
  onDay: Type.String({ format: 'date' }), kind: InOut, cents: Type.Integer({ minimum: 1, maximum: 100_000_000 }),
  category: Type.String({ maxLength: 60 }), description: Type.String({ maxLength: 300 }),
  eventId: Type.Union([Type.Null(), Type.Integer({ minimum: 1 })]),
  /** For a Scouter's own spending: whether they have been paid back. Left out: unchanged (a new claim starts unpaid). */
  settled: Type.Optional(Type.Boolean()),
})
export type LedgerInput = Static<typeof LedgerInput>
export const LedgerEntry = Type.Object({
  id: Type.Integer(), onDay: Type.String(), kind: InOut, cents: Type.Integer(), category: Type.String(), description: Type.String(),
  eventId: Type.Union([Type.Null(), Type.Integer()]), eventTitle: Type.String(),
  /** The receipt's file name; empty when there is none. */
  receipt: Type.String(),
  fromBank: Type.Boolean(), reconciled: Type.Boolean(),
  /** Who spent their own money, when someone did; settled once paid back. */
  claimedBy: Type.String(), settled: Type.Boolean(), mine: Type.Boolean(), addedBy: Type.String(),
})
export type LedgerEntry = Static<typeof LedgerEntry>
export const BudgetInput = Type.Object({ year: BooksYear, lines: Type.Array(Type.Object({ kind: InOut, category: Type.String({ minLength: 1, maxLength: 60 }), cents: Type.Integer({ minimum: 0, maximum: 1_000_000_000 }) }), { maxItems: 100 }) })
export type BudgetInput = Static<typeof BudgetInput>
export const Books = Type.Object({
  /** The Scouting year shown (1 September to 31 August), and those there is anything for. */
  year: Type.String(), years: Type.Array(Type.String()),
  entries: Type.Array(LedgerEntry),
  /** By category: what was planned and what happened. Empty for someone who only hands in receipts. */
  categories: Type.Array(Type.Object({ kind: InOut, category: Type.String(), budgetCents: Type.Integer(), actualCents: Type.Integer() })),
  inCents: Type.Integer(), outCents: Type.Integer(),
  /** What the wallets say families paid this year: to compare, not added in. */
  walletsCents: Type.Integer(),
  /** Receipts handed in and not yet paid back. */
  owedCents: Type.Integer(),
  events: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String() })),
  /** read: a receipt's photo can be read for its amount, date and shop. */
  may: Type.Object({ keep: Type.Boolean(), claim: Type.Boolean(), read: Type.Boolean() }),
})
export type Books = Static<typeof Books>
/** What was read from a receipt's photo: suggestions to check, each empty when it was not clear. */
export const ReceiptGuess = Type.Object({ cents: Type.Union([Type.Null(), Type.Integer()]), onDay: Type.Union([Type.Null(), Type.String()]), vendor: Type.String() })
export type ReceiptGuess = Static<typeof ReceiptGuess>
/** For IT: whether receipts are read. available: the reader is installed beside the tracker. */
export const ReceiptReading = Type.Object({ available: Type.Boolean(), on: Type.Boolean() })
export type ReceiptReading = Static<typeof ReceiptReading>
export const BankPreviewInput = Type.Object({ csv: Type.String({ minLength: 1, maxLength: 2_000_000 }) })
export const BankLine = Type.Object({
  ref: Type.String({ maxLength: 40 }), onDay: Type.String({ format: 'date' }), description: Type.String({ maxLength: 200 }), kind: InOut, cents: Type.Integer({ minimum: 1 }),
  /** known: already brought in. match: the same amount is in the books near that day (matchId). new: not in the books. */
  status: Type.Union([Type.Literal('known'), Type.Literal('match'), Type.Literal('new')]),
  matchId: Type.Union([Type.Null(), Type.Integer()]), matchSays: Type.String(),
  /** A guess from how a line like it was filed before. */
  category: Type.String({ maxLength: 60 }),
})
export type BankLine = Static<typeof BankLine>
export const BankPreview = Type.Object({ lines: Type.Array(BankLine), skipped: Type.Integer() })
export type BankPreview = Static<typeof BankPreview>
export const BankImportInput = Type.Object({
  lines: Type.Array(Type.Object({
    ref: Type.String({ minLength: 8, maxLength: 40 }), onDay: Type.String({ format: 'date' }), description: Type.String({ maxLength: 200 }), kind: InOut, cents: Type.Integer({ minimum: 1, maximum: 100_000_000 }),
    category: Type.String({ maxLength: 60 }),
    /** An entry already in the books that this line is: it is ticked as seen at the bank, and no new entry is made. */
    matchId: Type.Union([Type.Null(), Type.Integer({ minimum: 1 })]),
  }), { maxItems: 2000 }),
})
export type BankImportInput = Static<typeof BankImportInput>

// Planning tools: the task board, activity ideas and campfire programmes.
const DayOrNull = Type.Union([Type.Null(), Type.String({ format: 'date' })])
const EventRef = Type.Union([Type.Null(), Type.Integer({ minimum: 1 })])
export const TaskStatus = Type.Union([Type.Literal('todo'), Type.Literal('doing'), Type.Literal('done')])
export type TaskStatus = Static<typeof TaskStatus>
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = { todo: 'To do', doing: 'Under way', done: 'Done' }
export const TaskInput = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 150 }), notes: Type.String({ maxLength: 2000 }), who: Type.String({ maxLength: 80 }),
  dueOn: DayOrNull, status: TaskStatus, eventId: EventRef,
})
export type TaskInput = Static<typeof TaskInput>
export const IdeaPlace = Type.Union([Type.Literal('indoor'), Type.Literal('outdoor'), Type.Literal('either')])
export const IDEA_PLACE_LABELS = { indoor: 'Indoors', outdoor: 'Outdoors', either: 'Either' } as const
export const IdeaInput = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 150 }), description: Type.String({ maxLength: 4000 }),
  /** A program area's id, or empty. */
  area: Type.String({ maxLength: 20 }),
  minutes: Type.Union([Type.Null(), Type.Integer({ minimum: 1, maximum: 1440 })]), place: IdeaPlace, materials: Type.String({ maxLength: 1000 }),
})
export type IdeaInput = Static<typeof IdeaInput>
export const CAMPFIRE_KINDS = { opening: 'Opening', song: 'Song', skit: 'Skit', yell: 'Yell or cheer', game: 'Game', story: 'Story', quiet: 'Quiet song', reflection: 'Reflection', closing: 'Closing', other: 'Other' } as const
export const CampfireItem = Type.Object({
  kind: Type.Union([Type.Literal('opening'), Type.Literal('song'), Type.Literal('skit'), Type.Literal('yell'), Type.Literal('game'), Type.Literal('story'), Type.Literal('quiet'), Type.Literal('reflection'), Type.Literal('closing'), Type.Literal('other')]),
  title: Type.String({ maxLength: 150 }), who: Type.String({ maxLength: 80 }),
  minutes: Type.Union([Type.Null(), Type.Integer({ minimum: 1, maximum: 120 })]), notes: Type.String({ maxLength: 1000 }),
})
export type CampfireItem = Static<typeof CampfireItem>
export const CampfireInput = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 150 }), eventId: EventRef, heldOn: DayOrNull, notes: Type.String({ maxLength: 2000 }),
  items: Type.Array(CampfireItem, { maxItems: 60 }),
})
export type CampfireInput = Static<typeof CampfireInput>
export const Planning = Type.Object({
  tasks: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), notes: Type.String(), who: Type.String(), dueOn: Type.Union([Type.Null(), Type.String()]), status: TaskStatus, eventId: Type.Union([Type.Null(), Type.Integer()]), eventTitle: Type.String(), createdBy: Type.String() })),
  ideas: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), description: Type.String(), area: Type.String(), minutes: Type.Union([Type.Null(), Type.Integer()]), place: IdeaPlace, materials: Type.String(), addedBy: Type.String(), starter: Type.Boolean() })),
  campfires: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), eventId: Type.Union([Type.Null(), Type.Integer()]), eventTitle: Type.String(), heldOn: Type.Union([Type.Null(), Type.String()]), notes: Type.String(), items: Type.Array(CampfireItem), createdBy: Type.String() })),
  /** Events of the section a task or a campfire can be tied to: recent and coming. */
  events: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String() })),
  /** The section's Scouters, to choose who does a task. */
  scouters: Type.Array(Type.String()),
  may: Type.Object({ change: Type.Boolean() }),
})
export type Planning = Static<typeof Planning>

// The change log: who did what, when.
export const ChangeLog = Type.Object({
  entries: Type.Array(Type.Object({ id: Type.Integer(), at: Type.String(), who: Type.String(), action: Type.String(), about: Type.String(), detail: Type.String() })),
  more: Type.Boolean(),
})
export type ChangeLog = Static<typeof ChangeLog>

// Years-of-service pins.
export const ServicePins = Type.Object({
  people: Type.Array(Type.Object({
    memberId: Type.Integer(), name: Type.String(), kind: Type.String(),
    /** The day their Scouting began, as far as the tracker knows; null when it does not. */
    since: Type.Union([Type.Null(), Type.String()]),
    /** Whole years since then. */
    years: Type.Integer(),
    /** The highest pin recorded as given, and when; 0 when none. */
    given: Type.Integer(), givenOn: Type.Union([Type.Null(), Type.String()]),
  })),
  may: Type.Object({ give: Type.Boolean() }),
})
export type ServicePins = Static<typeof ServicePins>
export const ServicePinInput = Type.Object({ memberId: Type.Integer({ minimum: 1 }), years: Type.Integer({ minimum: 0, maximum: 80 }) })
export type ServicePinInput = Static<typeof ServicePinInput>

// The waiting list.
export const WaitlistStatus = Type.Union([Type.Literal('waiting'), Type.Literal('offered'), Type.Literal('joined')])
export const WAITLIST_STATUS_LABELS = { waiting: 'Waiting', offered: 'Place offered', joined: 'Joined' } as const
export const WaitlistInput = Type.Object({
  firstName: Type.String({ minLength: 1, maxLength: 80 }), lastName: Type.String({ maxLength: 80 }),
  birthdate: Type.Union([Type.Null(), Type.String({ format: 'date' })]),
  askedOn: Type.String({ format: 'date' }),
  /** How to reach the family. Left out by someone who may not see it: unchanged. */
  contact: Type.Optional(Type.Object({ name: Type.String({ maxLength: 120 }), email: Type.String({ maxLength: 200 }), phone: Type.String({ maxLength: 40 }) })),
  notes: Type.String({ maxLength: 1000 }),
  status: Type.Union([Type.Literal('waiting'), Type.Literal('offered')]),
})
export type WaitlistInput = Static<typeof WaitlistInput>
export const Waitlist = Type.Object({
  entries: Type.Array(Type.Object({
    id: Type.Integer(), firstName: Type.String(), lastName: Type.String(), birthdate: Type.Union([Type.Null(), Type.String()]), askedOn: Type.String(),
    /** Null for someone who may not see private details. */
    contact: Type.Union([Type.Null(), Type.Object({ name: Type.String(), email: Type.String(), phone: Type.String() })]),
    notes: Type.String(), status: WaitlistStatus,
    /** The member they became, once joined. */
    memberId: Type.Union([Type.Null(), Type.Integer()]),
  })),
  may: Type.Object({ change: Type.Boolean() }),
})
export type Waitlist = Static<typeof Waitlist>

// The badge catalogue.

/** Hiding badges from the section's list, or showing them again. */
/** The patrols board: the section's patrols and who is in each, with names only. */
export const PatrolBoard = Type.Object({
  patrols: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String() })),
  members: Type.Array(Type.Object({ id: Type.Integer(), firstName: Type.String(), lastName: Type.String(), kind: Type.String(), patrolId: Type.Union([Type.Null(), Type.Integer()]) })),
  /** edit: may arrange. leaders: Scouters may be shown and placed too (not for the youth Troop Leader). */
  may: Type.Object({ edit: Type.Boolean(), leaders: Type.Boolean() }),
})
export type PatrolBoard = Static<typeof PatrolBoard>
export const BadgesHiddenInput = Type.Object({ ids: Type.Array(Type.String({ pattern: '^[a-z0-9_]{1,80}$' }), { minItems: 1, maxItems: 500 }), hidden: Type.Boolean() })
export type BadgesHiddenInput = Static<typeof BadgesHiddenInput>
export const BadgeSummary = Type.Object({
  id: Type.String(),
  name: Type.String(),
  shortName: Type.String(),
  type: Type.String(),
  category: Type.String(),
  oasSkill: Type.Union([Type.Null(), Type.String()]),
  oasStage: Type.Union([Type.Null(), Type.Integer()]),
  troopMade: Type.Boolean(),
  hasImage: Type.Boolean(),
})
export type BadgeSummary = Static<typeof BadgeSummary>

export const Requirement = Type.Object({
  id: Type.String(),
  code: Type.String(),
  text: Type.String(),
  detail: Type.String(),
  counts: Type.Boolean(),
  subLogic: Type.String(),
  autoLogic: Type.String(),
})
export type Requirement = Static<typeof Requirement>
/** A badge the troop makes up itself: a name, what it is for, and its requirements in order. */
export const TroopBadgeInput = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 80 }),
  purpose: Type.String({ maxLength: 4000 }),
  /** In order. One with an id is an existing requirement (its text may change); one without is new. One left out is removed. */
  requirements: Type.Array(Type.Object({ id: Type.Optional(Type.String({ maxLength: 120 })), text: Type.String({ minLength: 1, maxLength: 1000 }) }), { minItems: 1, maxItems: 40 }),
  retired: Type.Optional(Type.Boolean()),
})
export type TroopBadgeInput = Static<typeof TroopBadgeInput>
export const BADGE_PICTURE_MAX_BYTES = 400_000

export const BadgeDetail = Type.Intersect([
  BadgeSummary,
  Type.Object({
    logic: Type.String(),
    /** Troop-made and no longer used: kept for those who earned it, hidden from the list. */
    retired: Type.Boolean(),
    /** The signed-in person may change it: a troop-made badge, for leaders who sign off badges. */
    mayEdit: Type.Boolean(),
    purpose: Type.String(),
    notes: Type.String(),
    resources: Type.String(),
    requirements: Type.Array(Requirement),
  }),
])
export type BadgeDetail = Static<typeof BadgeDetail>

// Badge progress.

const Recorded = {
  at: Type.String(), recordedBy: Type.String(), notes: Type.String(),
  /** The event it came from, when it came from one. */
  event: Type.Optional(Type.Union([Type.Null(), Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String() })])),
}

export const MemberProgress = Type.Object({
  /** Each OAS skill with a stage complete or under way: the highest complete, and the next one's count. */
  oas: Type.Array(Type.Object({
    skill: Type.String(),
    stage: Type.Integer(),
    next: Type.Union([Type.Null(), Type.Object({ badgeId: Type.String(), stage: Type.Integer(), done: Type.Integer(), total: Type.Integer() })]),
  })),
  /** The section's top award, for a youth: its six steps, with how far the counted ones are. */
  top: Type.Optional(Type.Union([Type.Null(), Type.Object({
    badgeId: Type.String(), name: Type.String(), hasImage: Type.Boolean(), complete: Type.Boolean(), awardedAt: Type.Union([Type.Null(), Type.String()]),
    steps: Type.Array(Type.Object({ code: Type.String(), label: Type.String(), done: Type.Boolean(), have: Type.Optional(Type.Number()), need: Type.Optional(Type.Number()) })),
  })])),
  stages: Type.Integer(),
  serviceHours: Type.Number(),
  nights: Type.Number(),
  hikes: Type.Number(),
  /** Every other badge with anything done. */
  badges: Type.Array(Type.Object({
    id: Type.String(), name: Type.String(), type: Type.String(), hasImage: Type.Boolean(),
    complete: Type.Boolean(), awardedAt: Type.Union([Type.Null(), Type.String()]), done: Type.Integer(), total: Type.Integer(),
  })),
})
export type MemberProgress = Static<typeof MemberProgress>

export const MemberBadge = Type.Object({
  badge: BadgeSummary,
  /** What the signed-in person may do here. */
  may: Type.Object({ signOff: Type.Boolean(), markReady: Type.Boolean() }),
  complete: Type.Boolean(),
  award: Type.Union([Type.Null(), Type.Object({ ...Recorded, handedOn: Type.Union([Type.Null(), Type.String()]), handedBy: Type.String() })]),
  requirements: Type.Array(Type.Object({
    id: Type.String(),
    code: Type.String(),
    text: Type.String(),
    counts: Type.Boolean(),
    done: Type.Boolean(),
    /** How: signed off, met by its rule (parts, a tally, other badges), or ready for review. */
    /** claimed: the scout says it is done, and a parent has yet to confirm. ready: a parent vouches for it. */
    how: Type.Union([Type.Null(), Type.Literal('signed'), Type.Literal('rule'), Type.Literal('ready'), Type.Literal('claimed')]),
    mark: Type.Union([Type.Null(), Type.Object(Recorded)]),
    /** Events still to come that work toward it. */
    coming: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String() })),
    tally: Type.Union([Type.Null(), Type.Object({
      total: Type.Number(),
      entries: Type.Array(Type.Object({ id: Type.Integer(), kind: Type.Union([Type.Literal('set'), Type.Literal('add')]), amount: Type.Number(), source: Type.String(), ...Recorded })),
    })]),
  })),
})
export type MemberBadge = Static<typeof MemberBadge>

// Recording progress.

const OnDay = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' })
const Note = Type.String({ maxLength: 500 })

/** Leaders with "badges" sign off (done); a youth's family may mark ready for review. */
export const MarkInput = Type.Object({ state: Type.Union([Type.Literal('done'), Type.Literal('ready')]), on: OnDay, notes: Note })
export type MarkInput = Static<typeof MarkInput>
export const AwardInput = Type.Object({ on: OnDay, notes: Note })
export type AwardInput = Static<typeof AwardInput>
export const TallyInput = Type.Object({
  kind: Type.Union([Type.Literal('add'), Type.Literal('set')]),
  amount: Type.Number({ minimum: -1000, maximum: 10000 }),
  on: OnDay,
  notes: Note,
})
export type TallyInput = Static<typeof TallyInput>

// Events.

export const EventStatus = Type.Union([Type.Literal('scheduled'), Type.Literal('tentative'), Type.Literal('cancelled')])
export const Answer = Type.Union([Type.Literal('yes'), Type.Literal('no'), Type.Literal('maybe')])
export type Answer = Static<typeof Answer>

/** Scouts Canada's six Program Areas: what an event is tagged with when it is planned. */
export const PROGRAM_AREAS = [
  { id: 'outdoors', name: 'Environment & Outdoors' },
  { id: 'leadership', name: 'Leadership' },
  { id: 'active', name: 'Active & Healthy Living' },
  { id: 'citizenship', name: 'Citizenship' },
  { id: 'creative', name: 'Creative Expression' },
  { id: 'beliefs', name: 'Beliefs & Values' },
] as const
const ProgramArea = Type.Union(PROGRAM_AREAS.map((a) => Type.Literal(a.id)))
/** Who led the planning. */
const LedBy = Type.Union([Type.Literal(''), Type.Literal('youth'), Type.Literal('shared'), Type.Literal('scouter')])
export const LED_BY = { youth: 'Youth-led', shared: 'Youth and Scouters together', scouter: 'Scouter-led' } as const
export const ScoutReviewInput = Type.Object({ rating: Type.Integer({ minimum: 1, maximum: 5 }), wentWell: Type.String({ maxLength: 500 }), change: Type.String({ maxLength: 500 }) })
export type ScoutReviewInput = Static<typeof ScoutReviewInput>
export const TroopReviewInput = Type.Object({ text: Type.String({ maxLength: 4000 }) })
export type TroopReviewInput = Static<typeof TroopReviewInput>

/** The types an event can be. An older event keeps a type that is not here until it is changed. */
export const EVENT_KINDS = ['Meeting', 'Camp', 'Hike', 'Paddle Expedition', 'Other Activity', 'Community Service', 'Fundraiser', 'Linking Event', 'Parent Participation', 'Virtual Event', 'Training', 'Planning', 'Deadline', 'Important Date'] as const

/** What an event costs one of its sections, where that differs from the section running it. */
export const SectionCost = Type.Object({ sectionId: Type.Integer({ minimum: 1 }), youthCents: Type.Integer({ minimum: 0, maximum: 1000000 }), leaderCents: Type.Integer({ minimum: 0, maximum: 1000000 }) })
export type SectionCost = Static<typeof SectionCost>
export const EventSummary = Type.Object({
  id: Type.Integer(),
  title: Type.String(),
  kind: Type.String(),
  startsAt: Type.String(),
  endsAt: Type.Union([Type.Null(), Type.String()]),
  allDay: Type.Boolean(),
  location: Type.String(),
  status: EventStatus,
  /** Only leaders, the commissioner and the committee see it. */
  leadersOnly: Type.Boolean(),
  /** For adults: parents and Scouters, each answering for themselves. Youth do not see it. */
  adultsOnly: Type.Boolean(),
  /** The sections whose calendars it is on, the one running it first. */
  sections: Type.Array(Type.Integer()),
  /** Leaders: how many said yes and how many came. Families: null. */
  counts: Type.Union([Type.Null(), Type.Object({ yes: Type.Integer(), attended: Type.Integer() })]),
  /** A family's own youth: their answer and whether they came. */
  mine: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), answer: Type.Union([Type.Null(), Answer]), guests: Type.Integer(), attended: Type.Boolean() })),
})
export type EventSummary = Static<typeof EventSummary>
/** Birthdays of those on the roster now, for leaders: from each member's birth date. */
export const Birthday = Type.Object({ memberId: Type.Integer(), name: Type.String(), month: Type.Integer(), day: Type.Integer(), year: Type.Integer() })
export type Birthday = Static<typeof Birthday>

/** A spot on the map. */
export const Spot = Type.Object({ lat: Type.Number({ minimum: -90, maximum: 90 }), lon: Type.Number({ minimum: -180, maximum: 180 }) })
export type Spot = Static<typeof Spot>
/** A risk on an outing: what could happen, how it is handled, and who sees to it. */
/** The hospital chosen on the map and the way to it by road: what the plan's map draws. */
export const PlanRoute = Type.Object({ name: Type.String({ maxLength: 200 }), lat: Type.Number({ minimum: -90, maximum: 90 }), lon: Type.Number({ minimum: -180, maximum: 180 }), line: Type.Array(Type.Tuple([Type.Number(), Type.Number()]), { maxItems: 600 }) })
export type PlanRoute = Static<typeof PlanRoute>
export const EventRisk = Type.Object({ risk: Type.String({ maxLength: 300 }), plan: Type.String({ maxLength: 1500 }), lead: Type.String({ maxLength: 100 }) })
export type EventRisk = Static<typeof EventRisk>
/** Risks most outings share, to pick from and then change to suit. */
export const STANDARD_RISKS: EventRisk[] = [
  { risk: 'Travel to and from the outing', plan: 'Parents drive their own youth to and from the meeting place. Arrival and pick-up are at one agreed spot, and each youth is signed in and out with a Scouter.', lead: 'Parents' },
  { risk: 'Traffic in the parking lot and on nearby roads', plan: 'Youth are shown the hazards on arrival (busy areas, blind spots, roads) and cross only with a Scouter. No phones while walking through a parking lot.', lead: 'Scouters' },
  { risk: 'Trips, falls and minor injuries', plan: 'Rules and safety instructions come before each activity. Youth walk unless told an area is safe to run in, wear proper footwear and report any injury to a Scouter. First aiders and a kit are on site.', lead: 'Scouters' },
  { risk: 'Major medical emergency (head injury, anaphylaxis)', plan: 'Allergies are known before the outing and food is planned around them. The designated first aider takes the lead and calls 911 if needed; another Scouter moves the rest of the group away. Parents are told of all first aid and of every head injury, and an incident report is made.', lead: 'First aider' },
  { risk: 'Severe weather', plan: 'The forecast is watched before and during the outing. In thunder, high wind or whiteout the group moves to shelter or vehicles and everyone is counted. The outing is cancelled or cut short rather than carried on.', lead: 'Scouter in charge' },
  { risk: 'Cold: frostbite and hypothermia', plan: 'Parents get a kit list with proper clothing. Youth check their buddy for signs, warm-up breaks are in the schedule, and spare dry clothing is on hand.', lead: 'Scouters' },
  { risk: 'Heat: exhaustion and heat stroke', plan: 'Water, shade and rest breaks are planned. Youth bring a water bottle, hat and sunscreen. First aiders watch for signs.', lead: 'Scouters' },
  { risk: 'Lost or missing youth', plan: 'Youth stay with a buddy and within the bounds set on arrival, carry a whistle, and know to stay put if lost. Head counts are taken at each move.', lead: 'Scouters' },
  { risk: 'Wild animals', plan: 'The group travels together and makes noise on the trail. Food is stored away from sleeping areas. Youth are briefed on what to do if they meet an animal.', lead: 'Scouters' },
  { risk: 'Knives, axes, saws, stoves and lanterns', plan: 'Tools are used only under the eye of a trained Scouter, by youth who hold the permit for them, and are locked away when not in use.', lead: 'Scouter in charge' },
  { risk: 'Fire and burns', plan: 'Fires are lit only in the places allowed, with water and a shovel beside them, and are never left alone. A safe distance is marked around the fire and the stoves.', lead: 'Scouters' },
  { risk: 'Water', plan: 'Swimming and boating follow Scouts Canada\'s rules: qualified supervision, PFDs worn in boats, buddies in the water, and abilities checked first.', lead: 'Scouter in charge' },
  { risk: 'Someone who should not be there', plan: 'If it is safe, a Scouter tells the person this is a closed event. If there is any sign of danger the Scouter in charge calls 911 while the others move the youth to a safe place.', lead: 'Scouter in charge' },
]
export const RiskTier = Type.Union([Type.Literal(''), Type.Literal('green'), Type.Literal('yellow'), Type.Literal('red')])
export type RiskTier = Static<typeof RiskTier>
export const RISK_TIERS: { value: Exclude<RiskTier, ''>; label: string; means: string }[] = [
  { value: 'green', label: 'Green', means: 'A usual meeting or a low-risk activity.' },
  { value: 'yellow', label: 'Yellow', means: 'More risk: water, climbing, tools, fire, travel, or a night away.' },
  { value: 'red', label: 'Red', means: 'High risk: an expedition, somewhere remote, or hard conditions.' },
]
export const EventDetail = Type.Intersect([
  EventSummary,
  Type.Object({
    description: Type.String(),
    leaderNotes: Type.Union([Type.Null(), Type.String()]),
    costYouthCents: Type.Integer(),
    costLeaderCents: Type.Integer(),
    /** The sections it is for, named, the one running it first. */
    forSections: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String() })),
    /** Sections that pay differently. */
    sectionCosts: Type.Array(SectionCost),
    /** Guests may come along, and what each costs. */
    guestsAllowed: Type.Boolean(),
    costGuestCents: Type.Integer(),
    /** A date to remember: nobody answers or attends. */
    noAttendance: Type.Boolean(),
    /** How risky the Scouter planning it judges it; empty when not said. */
    riskTier: RiskTier,
    /** For Scouters: the reminders set for it, and when each went out. */
    reminders: Type.Union([Type.Null(), Type.Object({ askAgainDays: Type.Union([Type.Null(), Type.Integer()]), remindGoing: Type.Boolean(), askedAgainAt: Type.Union([Type.Null(), Type.String()]), remindedAt: Type.Union([Type.Null(), Type.String()]) })]),
    /** One of a series that repeats: how many come after this one. */
    series: Type.Optional(Type.Object({ later: Type.Integer() })),
    firstAiders: Type.String(), hospital: Type.String(), meetingPoint: Type.String(),
    evacuation: Type.String(), emergencyDriver: Type.String(), equipment: Type.String(), risks: Type.Array(EventRisk),
    /** For those who plan events: who of those going holds first aid in date, which the plan prints when no first aiders are named. */
    firstAidersGoing: Type.String(),
    /** Where it is on the map, when a leader has set the pin. */
    pin: Type.Union([Type.Null(), Spot]),
    /** For those who plan events: the hospital chosen on the map and the way there. */
    route: Type.Union([Type.Null(), PlanRoute]),
    signupsOpen: Type.Boolean(),
    /** The camp plan: how many things are on its timetable, and how many suggestions wait for a leader. */
    campBlocks: Type.Integer(),
    campSuggested: Type.Integer(),
    requirements: Type.Array(Type.Object({ id: Type.String(), badgeId: Type.String(), badgeName: Type.String(), code: Type.String() })),
    /** What coming adds for each youth: nights at camp, hikes, service hours. */
    nights: Type.Integer(),
    hikes: Type.Integer(),
    serviceHours: Type.Number(),
    /** What the signed-in person may do here. */
    may: Type.Object({ edit: Type.Boolean(), attendance: Type.Boolean(), door: Type.Boolean(), answer: Type.Boolean(), signOff: Type.Boolean(), review: Type.Boolean() }),
    /** The plan: Program Areas, who led the planning, and what it is for. */
    areas: Type.Array(Type.String()),
    ledBy: Type.String(),
    lead: Type.String(),
    aims: Type.String(),
    /** The troop's review, and every scout's: for leaders, the commissioner and the committee. */
    review: Type.Union([Type.Null(), Type.Object({ text: Type.String(), by: Type.String(), at: Type.Union([Type.Null(), Type.String()]) })]),
    reviews: Type.Union([Type.Null(), Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), rating: Type.Integer(), wentWell: Type.String(), change: Type.String() }))]),
    /** A family's own youth who came, with the review each has given (rating null: not yet). */
    myReviews: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), rating: Type.Union([Type.Null(), Type.Integer()]), wentWell: Type.String(), change: Type.String() })),
    /** Everyone's answers and attendance, for leaders who see the roster; a family sees its own in "mine". */
    people: Type.Union([Type.Null(), Type.Array(Type.Object({
      memberId: Type.Integer(), firstName: Type.String(), lastName: Type.String(), kind: MemberKind,
      answer: Type.Union([Type.Null(), Answer]), guests: Type.Integer(), attended: Type.Boolean(),
      /** When they were signed in and out, when attendance was taken during the event. */
      arrivedAt: Type.Union([Type.Null(), Type.String()]), leftAt: Type.Union([Type.Null(), Type.String()]),
    }))]),
  }),
])
export type EventDetail = Static<typeof EventDetail>

/** The emergency response plan of an event, saved on its own page. */
export const EventPlanInput = Type.Object({
  firstAiders: Type.String({ maxLength: 300 }),
  hospital: Type.String({ maxLength: 4000 }),
  meetingPoint: Type.String({ maxLength: 300 }),
  pin: Type.Union([Type.Null(), Spot]),
  evacuation: Type.String({ maxLength: 2000 }),
  emergencyDriver: Type.String({ maxLength: 200 }),
  equipment: Type.String({ maxLength: 2000 }),
  risks: Type.Array(EventRisk, { maxItems: 30 }),
  /** Left out, the route on file stays. */
  route: Type.Optional(Type.Union([Type.Null(), PlanRoute])),
})
export type EventPlanInput = Static<typeof EventPlanInput>
/** How a new event repeats: every so many weeks, up to and including a last day (YYYY-MM-DD). */
export const EventRepeat = Type.Object({ weeks: Type.Union([Type.Literal(1), Type.Literal(2), Type.Literal(4)]), until: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }) })
export type EventRepeat = Static<typeof EventRepeat>
export const REPEAT_MAX = 60
/** The badge work a type of event usually covers in the section: filled in on a new event of that type. */
export const EventKindDefault = Type.Object({ kind: Type.String({ minLength: 1, maxLength: 60 }), requirements: Type.Array(Type.Object({ id: Type.String(), badgeId: Type.String() })) })
export type EventKindDefault = Static<typeof EventKindDefault>
export const EventKindDefaultInput = Type.Object({ kind: Type.String({ minLength: 1, maxLength: 60 }), requirementIds: Type.Array(Type.String({ maxLength: 120 }), { maxItems: 200, uniqueItems: true }) })
export type EventKindDefaultInput = Static<typeof EventKindDefaultInput>
/** An event told to someone outside the group by email: what, when and where, and nothing about who is going. */
export const EventShareInput = Type.Object({ emails: Type.Array(Type.String({ minLength: 3, maxLength: 200 }), { minItems: 1, maxItems: 10 }), note: Type.String({ maxLength: 1000 }) })
export type EventShareInput = Static<typeof EventShareInput>
export const EventInput = Type.Object({
  /** Only when adding: also make the ones that follow. */
  repeat: Type.Optional(EventRepeat),
  title: Type.String({ minLength: 1, maxLength: 120 }),
  kind: Type.String({ maxLength: 60 }),
  startsAt: Type.String({ format: 'date-time' }),
  endsAt: Type.Union([Type.Null(), Type.String({ format: 'date-time' })]),
  allDay: Type.Boolean(),
  location: Type.String({ maxLength: 200 }),
  status: EventStatus,
  description: Type.String({ maxLength: 10000 }),
  leaderNotes: Type.String({ maxLength: 10000 }),
  costYouthCents: Type.Integer({ minimum: 0, maximum: 1000000 }),
  costLeaderCents: Type.Integer({ minimum: 0, maximum: 1000000 }),
  /** The other sections it is also for, besides the one running it. Left out: unchanged. */
  alsoSections: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { maxItems: 10, uniqueItems: true })),
  /** What it costs a section that pays differently. Left out: unchanged. */
  sectionCosts: Type.Optional(Type.Array(SectionCost, { maxItems: 10 })),
  leadersOnly: Type.Optional(Type.Boolean()),
  adultsOnly: Type.Optional(Type.Boolean()),
  guestsAllowed: Type.Optional(Type.Boolean()),
  costGuestCents: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000000 })),
  noAttendance: Type.Optional(Type.Boolean()),
  riskTier: Type.Optional(RiskTier),
  /** Reminders the tracker sends by itself: ask again those who have not answered, this many days before; remind those going, the day before. */
  askAgainDays: Type.Optional(Type.Union([Type.Null(), Type.Integer({ minimum: 1, maximum: 14 })])),
  remindGoing: Type.Optional(Type.Boolean()),
  areas: Type.Optional(Type.Array(ProgramArea, { maxItems: 6 })),
  ledBy: Type.Optional(LedBy),
  lead: Type.Optional(Type.String({ maxLength: 100 })),
  aims: Type.Optional(Type.String({ maxLength: 1000 })),
  nights: Type.Optional(Type.Integer({ minimum: 0, maximum: 60 })),
  hikes: Type.Optional(Type.Integer({ minimum: 0, maximum: 20 })),
  serviceHours: Type.Optional(Type.Number({ minimum: 0, maximum: 200 })),
  /** For the emergency response plan. */
  firstAiders: Type.Optional(Type.String({ maxLength: 300 })),
  hospital: Type.Optional(Type.String({ maxLength: 4000 })),
  meetingPoint: Type.Optional(Type.String({ maxLength: 300 })),
  pin: Type.Optional(Type.Union([Type.Null(), Spot])),
  route: Type.Optional(Type.Union([Type.Null(), PlanRoute])),
  evacuation: Type.Optional(Type.String({ maxLength: 2000 })),
  emergencyDriver: Type.Optional(Type.String({ maxLength: 200 })),
  equipment: Type.Optional(Type.String({ maxLength: 2000 })),
  risks: Type.Optional(Type.Array(EventRisk, { maxItems: 30 })),
  signupsOpen: Type.Boolean(),
  requirementIds: Type.Array(Type.String({ pattern: '^[A-Za-z0-9_.]{1,100}$' }), { maxItems: 200 }),
})
export type EventInput = Static<typeof EventInput>
// Events suggested by scouts.

export const PROPOSAL_STATUS = { waiting: 'Waiting for a Scouter', returned: 'Sent back to change', approved: 'Approved', declined: 'Declined' } as const
const ProposalStatus = Type.Union([Type.Literal('waiting'), Type.Literal('returned'), Type.Literal('approved'), Type.Literal('declined')])
/** An event a scout suggests, with its plan. */
export const ProposalInput = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 120 }),
  kind: Type.String({ maxLength: 60 }),
  startsAt: Type.String({ format: 'date-time' }),
  endsAt: Type.Union([Type.Null(), Type.String({ format: 'date-time' })]),
  location: Type.String({ maxLength: 200 }),
  /** Why the troop should do it. */
  why: Type.String({ minLength: 1, maxLength: 1000 }),
  costYouthCents: Type.Integer({ minimum: 0, maximum: 1000000 }),
  /** What to bring, one thing a line; who leads which part. */
  bring: Type.String({ maxLength: 2000 }),
  leads: Type.String({ maxLength: 1000 }),
  timetable: Type.Array(Type.Object({ day: Type.Integer({ minimum: 0, maximum: 30 }), starts: Type.String({ pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' }), title: Type.String({ minLength: 1, maxLength: 120 }) }), { maxItems: 40 }),
  areas: Type.Array(ProgramArea, { maxItems: 6 }),
  requirementIds: Type.Array(Type.String({ pattern: '^[A-Za-z0-9_.]{1,100}$' }), { maxItems: 60 }),
})
export type ProposalInput = Static<typeof ProposalInput>
export const Proposal = Type.Object({
  id: Type.Integer(), by: Type.String(), mine: Type.Boolean(),
  title: Type.String(), kind: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), location: Type.String(), why: Type.String(),
  costYouthCents: Type.Integer(), bring: Type.String(), leads: Type.String(),
  timetable: Type.Array(Type.Object({ day: Type.Integer(), starts: Type.String(), title: Type.String() })),
  areas: Type.Array(Type.String()),
  requirements: Type.Array(Type.Object({ id: Type.String(), badgeId: Type.String(), badgeName: Type.String(), code: Type.String() })),
  status: ProposalStatus, note: Type.String(), decidedBy: Type.String(), decidedAt: Type.Union([Type.Null(), Type.String()]),
  /** The event it became, once approved. */
  eventId: Type.Union([Type.Null(), Type.Integer()]),
  createdAt: Type.String(),
  may: Type.Object({ change: Type.Boolean(), decide: Type.Boolean() }),
})
export type Proposal = Static<typeof Proposal>
export const ProposalDecision = Type.Object({ decision: Type.Union([Type.Literal('approve'), Type.Literal('return'), Type.Literal('decline')]), note: Type.String({ maxLength: 1000 }) })
export type ProposalDecision = Static<typeof ProposalDecision>

// The camp plan: timetable, duties, menu and what to bring.

export const CAMP_BLOCK_KINDS = { activity: 'Activity', meal: 'Meal', other: 'Other' } as const
const Clock = Type.String({ pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' })
const CampBlockKind = Type.Union([Type.Literal('activity'), Type.Literal('meal'), Type.Literal('other')])
/** One thing on the timetable. From a scout it is a suggestion until a leader agrees to it. */
export const CampBlockInput = Type.Object({
  /** 0 is the day the event starts. */
  day: Type.Integer({ minimum: 0, maximum: 30 }),
  starts: Clock,
  ends: Type.Union([Type.Literal(''), Clock]),
  kind: CampBlockKind,
  title: Type.String({ minLength: 1, maxLength: 120 }),
  notes: Type.String({ maxLength: 1000 }),
  /** Who runs it. */
  lead: Type.String({ maxLength: 100 }),
  /** A meal: what is eaten, and what to buy for it (one thing a line). */
  menu: Type.String({ maxLength: 1000 }),
  shopping: Type.String({ maxLength: 2000 }),
  area: Type.Union([Type.Literal(''), ProgramArea]),
  requirementIds: Type.Array(Type.String({ pattern: '^[A-Za-z0-9_.]{1,100}$' }), { maxItems: 60 }),
  /** A suggested change to this block, in place of a new one. */
  replaces: Type.Optional(Type.Union([Type.Null(), Type.Integer({ minimum: 1 })])),
})
export type CampBlockInput = Static<typeof CampBlockInput>
export const CampBlock = Type.Object({
  id: Type.Integer(), day: Type.Integer(), starts: Type.String(), ends: Type.String(), kind: CampBlockKind,
  title: Type.String(), notes: Type.String(), lead: Type.String(), menu: Type.String(), shopping: Type.String(), area: Type.String(),
  requirements: Type.Array(Type.Object({ id: Type.String(), badgeId: Type.String(), badgeName: Type.String(), code: Type.String() })),
  status: Type.Union([Type.Literal('agreed'), Type.Literal('suggested')]),
  replaces: Type.Union([Type.Null(), Type.Integer()]),
  /** Who suggested it, and whether that is the person looking. */
  by: Type.String(), mine: Type.Boolean(),
})
export type CampBlock = Static<typeof CampBlock>
export const CampDuty = Type.Object({ duty: Type.String({ minLength: 1, maxLength: 60 }), who: Type.Array(Type.String({ maxLength: 80 }), { maxItems: 31 }) })
export const CampGear = Type.Object({ item: Type.String({ minLength: 1, maxLength: 120 }), who: Type.String({ maxLength: 80 }), packed: Type.Boolean() })
const CampNames = Type.Array(Type.String({ minLength: 1, maxLength: 80 }), { maxItems: 60 })
export const CampTent = Type.Object({ name: Type.String({ minLength: 1, maxLength: 40 }), who: CampNames })
export type CampTent = Static<typeof CampTent>
export const CampRide = Type.Object({ driver: Type.String({ minLength: 1, maxLength: 80 }), seats: Type.Integer({ minimum: 1, maximum: 60 }), who: CampNames, note: Type.String({ maxLength: 200 }) })
export type CampRide = Static<typeof CampRide>
/** Duties and what to bring, saved together. Tents and rides are the Scouters' to set: left out, they stay as they are. */
export const CampListsInput = Type.Object({
  roster: Type.Array(CampDuty, { maxItems: 20 }),
  gearPersonal: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 100 }),
  gearTroop: Type.Array(CampGear, { maxItems: 150 }),
  tents: Type.Optional(Type.Array(CampTent, { maxItems: 40 })),
  rides: Type.Optional(Type.Array(CampRide, { maxItems: 40 })),
})
export type CampListsInput = Static<typeof CampListsInput>
export const CampPlan = Type.Object({
  event: Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), allDay: Type.Boolean(), location: Type.String() }),
  /** The day the event starts (YYYY-MM-DD, Toronto) and how many days the plan covers. */
  firstDay: Type.String(),
  days: Type.Integer(),
  blocks: Type.Array(CampBlock),
  roster: Type.Array(CampDuty),
  gearPersonal: Type.Array(Type.String()),
  gearTroop: Type.Array(CampGear),
  /** Tents and rides: all of them for Scouters and scouts; for a family, the ones their own youth is in. */
  tents: Type.Array(CampTent),
  rides: Type.Array(CampRide),
  /** Who has said yes so far. */
  going: Type.Object({ youth: Type.Integer(), adults: Type.Integer() }),
  /** Their names, for those who fill in the lists. */
  goingNames: Type.Object({ youth: Type.Array(Type.String()), adults: Type.Array(Type.String()) }),
  /** For those who change the plan: the patrols, and earlier camps whose plan can be copied. */
  patrols: Type.Array(Type.String()),
  sources: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String() })),
  /** edit: the Scouters, everything. lists: also scouts, for duties and what to bring. */
  may: Type.Object({ edit: Type.Boolean(), suggest: Type.Boolean(), lists: Type.Boolean() }),
})
export type CampPlan = Static<typeof CampPlan>
/** A starting point for what each scout brings; the troop changes it to suit the camp. */
export const USUAL_KIT = ['Sleeping bag', 'Sleeping pad', 'Pillow', 'Warm layers and a spare set of clothes', 'Rain jacket', 'Hat and gloves', 'Sturdy shoes or boots', 'Pyjamas', 'Toothbrush and toothpaste', 'Water bottle', 'Mess kit: plate, bowl, mug, cutlery', 'Flashlight or headlamp', 'Uniform and necker', 'Any medication, handed to a Scouter']
export const USUAL_DUTIES = ['Cooking', 'Clean-up', 'Fire and water']

export const AnswerInput = Type.Object({ answer: Type.Union([Type.Null(), Answer]), guests: Type.Optional(Type.Integer({ minimum: 0, maximum: 10 })) })
export type AnswerInput = Static<typeof AnswerInput>
// The sign-up sheet: shifts (time slots) and slots with no time (something to bring, a job) that people sign up for.
/** Whom a place on a sign-up sheet is for. */
export const ShiftFor = Type.Union([Type.Literal('anyone'), Type.Literal('youth'), Type.Literal('adults')])
export type ShiftFor = Static<typeof ShiftFor>
export const ShiftInput = Type.Object({
  for: Type.Optional(ShiftFor),
  /** For the youth of one of the event's sections only. */
  sectionId: Type.Optional(Type.Union([Type.Null(), Type.Integer({ minimum: 1 })])),
  /** Left out for a new shift. */
  id: Type.Optional(Type.Integer({ minimum: 1 })),
  title: Type.String({ minLength: 1, maxLength: 80 }),
  /** Both, or neither for a slot with no time. */
  startsAt: Type.Union([Type.Null(), Type.String({ format: 'date-time' })]), endsAt: Type.Union([Type.Null(), Type.String({ format: 'date-time' })]),
  /** How many people it needs; 0 when any number will do. */
  wanted: Type.Integer({ minimum: 0, maximum: 500 }),
})
export const ShiftsInput = Type.Object({ hoursCount: Type.Boolean(), /** Families offer for every place they could take and a Scouter sets the schedule. Left out: unchanged. */ decided: Type.Optional(Type.Boolean()), shifts: Type.Array(ShiftInput, { maxItems: 60 }) })
export type ShiftsInput = Static<typeof ShiftsInput>
export const Shifts = Type.Object({
  /** Whether a youth who came gets the hours of their shifts as service hours. */
  hoursCount: Type.Boolean(),
  shifts: Type.Array(Type.Object({
    id: Type.Integer(), title: Type.String(), startsAt: Type.Union([Type.Null(), Type.String()]), endsAt: Type.Union([Type.Null(), Type.String()]), wanted: Type.Integer(), taken: Type.Integer(), for: ShiftFor, sectionId: Type.Union([Type.Null(), Type.Integer()]),
    /** Who is on it: everyone for Scouters who see the roster, a family's own otherwise. While a schedule is being made, a family sees none. */
    people: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), note: Type.String() })),
    /** Who said they could take it and is not on it: seen as people is. */
    offers: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), note: Type.String() })),
  })),
  /** Families offer for every place they could take, and a Scouter sets the schedule. */
  decided: Type.Boolean(),
  /** When the schedule was sent; null while offers are being taken (or the sheet is first come, first served). */
  publishedAt: Type.Union([Type.Null(), Type.String()]),
  /** How many people have a change they have not been told of. For those who set the schedule. */
  toTell: Type.Integer(),
  /** Those the signed-in person signs up: a family's own; for Scouters who see the roster, everyone who could come. */
  /** memberId 0 is the signed-in adult who has no record of their own yet: one is made when they sign up. */
  pick: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), own: Type.Boolean(), youth: Type.Boolean() })),
  may: Type.Object({ manage: Type.Boolean(), signUp: Type.Boolean() }),
})
export type Shifts = Static<typeof Shifts>
/** What sending the schedule did. */
export const ShiftsSent = Type.Object({ sheet: Shifts, told: Type.Integer(), unreached: Type.Array(Type.String()) })
export type ShiftsSent = Static<typeof ShiftsSent>
export const ShiftSignupInput = Type.Object({ on: Type.Boolean(), /** A few words with the sign-up ("I can bring two"). Left out: unchanged. */ note: Type.Optional(Type.String({ maxLength: 120 })) })

/** The roll of an event that is on now, for the top of a Scouter's home page. */
export const RollEvent = Type.Object({
  eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]),
  /** Those who said they are coming first, then everyone else by small group, then the Scouters. */
  groups: Type.Array(Type.Object({ title: Type.String(), people: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), here: Type.Boolean(), arrivedAt: Type.Union([Type.Null(), Type.String()]), leftAt: Type.Union([Type.Null(), Type.String()]) })) })),
})
export type RollEvent = Static<typeof RollEvent>
export const RollNow = Type.Object({ events: Type.Array(RollEvent) })
export type RollNow = Static<typeof RollNow>
/** here: signed in (or not at all). left, when given: signed out, or back again. */
/** at: when the tap was made, for one kept on the phone until there was signal again. */
export const HereInput = Type.Object({ here: Type.Boolean(), left: Type.Optional(Type.Boolean()), at: Type.Optional(Type.String({ format: 'date-time' })) })
export type HereInput = Static<typeof HereInput>
export const AttendanceInput = Type.Object({ memberIds: Type.Array(Type.Integer({ minimum: 1 }), { maxItems: 500 }) })
export type AttendanceInput = Static<typeof AttendanceInput>

/** Signing off an event's badge work for the youth who were there. */
export const EventSignoffs = Type.Object({
  requirements: Type.Array(Type.Object({ id: Type.String(), badgeId: Type.String(), badgeName: Type.String(), code: Type.String(), text: Type.String(), tally: Type.Boolean() })),
  /** Who already has which requirement signed off: [memberId, requirementId]. */
  done: Type.Array(Type.Tuple([Type.Integer(), Type.String()])),
})
export type EventSignoffs = Static<typeof EventSignoffs>
export const EventSignoffInput = Type.Object({
  requirementIds: Type.Array(Type.String({ pattern: '^[A-Za-z0-9_.]{1,100}$' }), { minItems: 1, maxItems: 200 }),
  memberIds: Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, maxItems: 500 }),
  notes: Type.String({ maxLength: 500 }),
})
export type EventSignoffInput = Static<typeof EventSignoffInput>

// Fees and payments (tracked by hand; amounts in cents, refunds negative).

export const PaymentMethod = Type.Union([Type.Literal('etransfer'), Type.Literal('cash'), Type.Literal('cheque'), Type.Literal('card'), Type.Literal('credit'), Type.Literal('other')])
export type PaymentMethod = Static<typeof PaymentMethod>
export const METHOD_LABELS: Record<PaymentMethod, string> = { etransfer: 'e-Transfer', cash: 'Cash', cheque: 'Cheque', card: 'Card', credit: 'Credit (fundraising)', other: 'Other' }

export const Payment = Type.Object({
  id: Type.Integer(), memberId: Type.Integer(), eventId: Type.Union([Type.Null(), Type.Integer()]), eventTitle: Type.Union([Type.Null(), Type.String()]),
  cents: Type.Integer(), method: PaymentMethod, deposit: Type.Boolean(), onDay: Type.String(), notes: Type.String(), recordedBy: Type.String(),
})
export type Payment = Static<typeof Payment>

export const MemberFees = Type.Object({
  /** Owed minus paid over everything: positive means money is owed. */
  balanceCents: Type.Integer(),
  events: Type.Array(Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), owedCents: Type.Integer(), paidCents: Type.Integer() })),
  payments: Type.Array(Payment),
  /** The wallet, oldest first: money in (positive) and event costs (negative), with the wallet's balance after each. */
  statement: Type.Array(Type.Object({
    day: Type.String(), cents: Type.Integer(), walletCents: Type.Integer(), label: Type.String(),
    eventId: Type.Union([Type.Null(), Type.Integer()]), paymentId: Type.Union([Type.Null(), Type.Integer()]),
  })),
  may: Type.Object({ record: Type.Boolean() }),
})
export type MemberFees = Static<typeof MemberFees>

export const EventFees = Type.Object({
  people: Type.Array(Type.Object({
    memberId: Type.Integer(), firstName: Type.String(), lastName: Type.String(), kind: MemberKind,
    owedCents: Type.Integer(), paidCents: Type.Integer(), priceCents: Type.Union([Type.Null(), Type.Integer()]),
  })),
  payments: Type.Array(Payment),
})
export type EventFees = Static<typeof EventFees>

export const Balance = Type.Object({ memberId: Type.Integer(), firstName: Type.String(), lastName: Type.String(), kind: MemberKind, owedCents: Type.Integer(), paidCents: Type.Integer(), /** No longer a member: listed apart. */ past: Type.Boolean() })
export type Balance = Static<typeof Balance>

/** How a section takes money, as IT setup sees it. The Square token is never sent back: only whether one is kept. */
/** What to charge a card so that, after a fee of so many basis points plus fixed cents, the whole amount arrives. */
export function withCardFee(cents: number, bp: number, fixed: number): number {
  if (cents <= 0 || (!bp && !fixed)) return cents
  let charge = Math.round((cents + fixed) / (1 - bp / 10000))
  while (charge - Math.round((charge * bp) / 10000) - fixed < cents) charge++
  return charge
}
export const PaymentAccount = Type.Object({
  sectionId: Type.Integer(), section: Type.String(),
  square: Type.Object({ on: Type.Boolean(), env: Type.Union([Type.Literal('production'), Type.Literal('sandbox')]), hasToken: Type.Boolean(), location: Type.String(), /** The card fee added to what a family pays: a percentage and so many cents. */ feePercent: Type.Number(), feeCents: Type.Integer() }),
  etransfer: Type.Object({ email: Type.String(), note: Type.String() }),
})
export type PaymentAccount = Static<typeof PaymentAccount>
export const PaymentAccountInput = Type.Object({
  square: Type.Object({ on: Type.Boolean(), env: Type.Union([Type.Literal('production'), Type.Literal('sandbox')]), /** Empty: keep the one there is. */ token: Type.String({ maxLength: 300 }), location: Type.String({ maxLength: 60 }), feePercent: Type.Optional(Type.Number({ minimum: 0, maximum: 10 })), feeCents: Type.Optional(Type.Integer({ minimum: 0, maximum: 500 })) }),
  etransfer: Type.Object({ email: Type.String({ maxLength: 200 }), note: Type.String({ maxLength: 300 }) }),
})
export type PaymentAccountInput = Static<typeof PaymentAccountInput>
export const SquareCheck = Type.Object({ ok: Type.Boolean(), message: Type.String(), locations: Type.Array(Type.Object({ id: Type.String(), name: Type.String(), currency: Type.String(), status: Type.String() })) })
export type SquareCheck = Static<typeof SquareCheck>
/** The ways a member's balance can be paid now. */
export const PayWays = Type.Object({
  owingCents: Type.Integer(), card: Type.Boolean(),
  /** What a card is charged to pay it all: what is owing plus the card fee. */
  cardCents: Type.Integer(),
  /** A card payment already started and not yet seen as paid. */
  waiting: Type.Union([Type.Null(), Type.Object({ url: Type.String(), cents: Type.Integer(), chargeCents: Type.Integer() })]),
  etransfer: Type.Union([Type.Null(), Type.Object({
    email: Type.String(), note: Type.String(), reference: Type.String(),
    /** The family has said it was sent, and nobody has yet said whether it arrived. */
    sent: Type.Union([Type.Null(), Type.Object({ id: Type.Integer(), cents: Type.Integer(), on: Type.String() })]),
  })]),
  /** Whether this person may say an e-transfer arrived. */
  mayConfirm: Type.Boolean(),
})
/** An e-transfer a family says it sent, waiting for someone who handles money. */
export const EtransferWaiting = Type.Object({ id: Type.Integer(), memberId: Type.Integer(), name: Type.String(), cents: Type.Integer(), on: Type.String(), saidBy: Type.String(), reference: Type.String() })
export type EtransferWaiting = Static<typeof EtransferWaiting>
export type PayWays = Static<typeof PayWays>
export const PaymentInput = Type.Object({
  memberId: Type.Integer({ minimum: 1 }),
  eventId: Type.Union([Type.Null(), Type.Integer({ minimum: 1 })]),
  cents: Type.Integer({ minimum: -10000000, maximum: 10000000 }),
  method: PaymentMethod,
  deposit: Type.Boolean(),
  onDay: Type.String({ format: 'date' }),
  notes: Type.String({ maxLength: 500 }),
})
export type PaymentInput = Static<typeof PaymentInput>

/** A fundraiser's proceeds, shared out into wallets as credits. */
export const FundraiserInput = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
  onDay: Type.String({ format: 'date' }),
  shares: Type.Array(Type.Object({ memberId: Type.Integer({ minimum: 1 }), cents: Type.Integer({ minimum: 1, maximum: 10000000 }) }), { minItems: 1, maxItems: 400 }),
})
export type FundraiserInput = Static<typeof FundraiserInput>
export const Fundraiser = Type.Object({
  id: Type.Integer(), name: Type.String(), onDay: Type.String(), totalCents: Type.Integer(), recordedBy: Type.String(),
  shares: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), cents: Type.Integer() })),
})
export type Fundraiser = Static<typeof Fundraiser>

// The Group's and a section's papers and gear.
export const RECORD_KINDS = { minutes: 'Minutes', agenda: 'Agendas', financial: 'Financial statements', planning: 'Planning', resource: 'Resources', other: 'Other' } as const
export const RecordKind = Type.Union([Type.Literal('agenda'), Type.Literal('minutes'), Type.Literal('financial'), Type.Literal('planning'), Type.Literal('resource'), Type.Literal('other')])
export type RecordKind = Static<typeof RecordKind>
export const RecordAudience = Type.Union([Type.Literal('leaders'), Type.Literal('committee')])
export const EQUIPMENT_CONDITIONS = { good: 'Good', fair: 'Fair', repair: 'Needs repair', retired: 'Retired' } as const
export const EquipmentCondition = Type.Union([Type.Literal('good'), Type.Literal('fair'), Type.Literal('repair'), Type.Literal('retired')])
export const EquipmentInput = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }), quantity: Type.Integer({ minimum: 0, maximum: 100000 }), condition: EquipmentCondition,
  location: Type.String({ maxLength: 120 }), notes: Type.String({ maxLength: 500 }),
})
export type EquipmentInput = Static<typeof EquipmentInput>
/** The testers' checklist: what the person has tried, and for those who manage sign-ins what the others have. */
const TryDone = Type.Object({ step: Type.String(), note: Type.String(), on: Type.String() })
export const TryIt = Type.Object({ mine: Type.Array(TryDone), others: Type.Array(Type.Object({ name: Type.String(), steps: Type.Array(TryDone) })) })
export type TryIt = Static<typeof TryIt>
const DemoId = Type.Union([Type.Null(), Type.Integer()])
/** The demo on the preview copy: whether it is on, and the made-up things the checklist points at. */
export const Demo = Type.Object({ on: Type.Boolean(), mayReset: Type.Boolean(), meeting: DemoId, camp: DemoId, thread: DemoId, proposal: DemoId, youth: DemoId, family: Type.Union([Type.Null(), Type.String()]), sheet: DemoId, adults: DemoId, offers: DemoId })
export type Demo = Static<typeof Demo>
/** The seacan: gear the whole Group shares, and what is out of it now. */
export const Seacan = Type.Object({
  items: Type.Array(Type.Object({
    id: Type.Integer(), name: Type.String(), quantity: Type.Integer(), out: Type.Integer(), condition: EquipmentCondition, location: Type.String(), notes: Type.String(),
    /** The section it belongs to, and whether the person asking keeps that section's gear. */
    owner: Type.String(), mine: Type.Boolean(),
  })),
  loans: Type.Array(Type.Object({
    id: Type.Integer(), itemId: Type.Integer(), name: Type.String(), quantity: Type.Integer(), section: Type.String(), purpose: Type.String(),
    takenBy: Type.String(), takenOn: Type.String(), dueOn: Type.Union([Type.Null(), Type.String()]), overdue: Type.Boolean(),
    /** Whether the person asking may bring it back: their section took it, or they keep the item. */
    mine: Type.Boolean(),
  })),
  /** The section things are taken out for. */
  section: Type.String(),
  /** use: take out and bring back. keep: add, change and remove what is on the list. */
  may: Type.Object({ use: Type.Boolean(), keep: Type.Boolean() }),
})
export type Seacan = Static<typeof Seacan>
export const SeacanOutInput = Type.Object({ quantity: Type.Integer({ minimum: 1, maximum: 100000 }), purpose: Type.String({ maxLength: 120 }), dueOn: Type.Union([Type.Null(), Type.String({ format: 'date' })]) })
export type SeacanOutInput = Static<typeof SeacanOutInput>
export const SeacanInInput = Type.Object({ note: Type.String({ maxLength: 300 }) })
export type SeacanInInput = Static<typeof SeacanInInput>
export const Records = Type.Object({
  documents: Type.Array(Type.Object({
    id: Type.Integer(), kind: RecordKind, title: Type.String(), onDay: Type.String(), fileName: Type.String(), type: Type.String(), bytes: Type.Integer(),
    audience: RecordAudience, addedBy: Type.String(),
  })),
  equipment: Type.Array(Type.Intersect([Type.Object({ id: Type.Integer(), updatedBy: Type.String(), updatedAt: Type.String(), /** Shared with the whole Group. */ inSeacan: Type.Boolean() }), EquipmentInput])),
  may: Type.Object({ /** Add and remove papers. */ file: Type.Boolean(), /** See and file papers for the Committee only. */ committee: Type.Boolean(), /** Change the gear list. */ gear: Type.Boolean() , /** Put the section's gear in the seacan. */ seacan: Type.Boolean() }),
})
export type Records = Static<typeof Records>

/** A youth's Scouting record, for a year in review or to take to another group. */
export const MemberRecord = Type.Object({
  member: Type.Object({ id: Type.Integer(), name: Type.String(), membershipNumber: Type.Union([Type.Null(), Type.String()]), scoutingSince: Type.Union([Type.Null(), Type.String()]) }),
  group: Type.String(),
  /** The dates asked for; null for everything. */
  from: Type.Union([Type.Null(), Type.String()]), to: Type.Union([Type.Null(), Type.String()]),
  stays: Type.Array(Type.Object({ section: Type.String(), role: Type.String(), status: Type.String(), joinedOn: Type.Union([Type.Null(), Type.String()]), leftOn: Type.Union([Type.Null(), Type.String()]) })),
  /** Badges awarded in the dates. */
  awards: Type.Array(Type.Object({ badgeId: Type.String(), name: Type.String(), type: Type.String(), hasImage: Type.Boolean(), at: Type.String() })),
  /** Outdoor Adventure Skills: the highest stage complete in each, as of now. */
  oas: Type.Array(Type.Object({ skill: Type.String(), stage: Type.Integer() })),
  /** Badges under way, as of now: what a new group would carry on with. */
  underWay: Type.Array(Type.Object({ name: Type.String(), done: Type.Integer(), total: Type.Integer(), signed: Type.Array(Type.String()) })),
  /** In the dates, and in all. */
  counts: Type.Object({ nights: Type.Number(), hikes: Type.Number(), serviceHours: Type.Number(), events: Type.Integer(), signedOff: Type.Integer() }),
  totals: Type.Object({ nights: Type.Number(), hikes: Type.Number(), serviceHours: Type.Number(), stages: Type.Integer() }),
  /** What they came to in the dates, with the badge work signed off there and what they said about it. */
  events: Type.Array(Type.Object({
    id: Type.Integer(), title: Type.String(), kind: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), allDay: Type.Boolean(), location: Type.String(),
    nights: Type.Number(), badges: Type.Array(Type.String()), said: Type.String(),
  })),
})
export type MemberRecord = Static<typeof MemberRecord>
// Not "integer or null": with type coercion on, 0 would turn into null.
export const PriceInput = Type.Object({ cents: Type.Integer({ minimum: 0, maximum: 10000000 }) })
export type PriceInput = Static<typeof PriceInput>

// Activity application forms (Scouts Canada's AAF).

/** The checklist, in the order shown. Keys match ScoutsTracker's. */
export const ACTIVITY_CHECKLIST = [
  ['ageappropriate', 'Meets the youth\'s needs and suits their age'],
  ['adultstrained', 'Someone attending has the skills and training it needs'],
  ['youthprepared', 'Youth attending have been trained for it'],
  ['arearesearched', 'Site checked or researched within the last two months'],
  ['equipmentchecked', 'Equipment is in good repair'],
  ['hazardsidentified', 'Hazards identified, risk plan in place'],
  ['riskassessed', 'Risk level assessed and acceptable, emergency plan made'],
  ['hospitallocated', 'Directions to the nearest doctor or hospital'],
  ['emergencycollated', 'Emergency forms and contact list on hand'],
  ['medicationcollected', 'Medication information and schedule collected'],
  ['firstaidavailable', 'First aid training and kit suit the activity'],
  ['nutritionconsidered', 'Menu allows for allergies and diets'],
  ['hygieneplanned', 'Personal hygiene planned for'],
  ['knivesappropriate', 'Knives and tools suit the activity'],
  ['coedconsidered', 'Co-ed arrangements considered'],
  ['parentsbriefed', 'Parents briefed on the place, activities, preparation and risks'],
  ['parentforms', 'Parent helpers have signed the Code of Conduct and done Safe from Harm (police check if needed)'],
  ['bppfollowed', 'Scouts Canada\'s policies, standards and procedures are followed'],
  ['gcnotified', 'Group Committee notified and approves'],
  ['submitterincompliance', 'I follow Scouts Canada and government health and safety rules'],
] as const
export type ChecklistKey = (typeof ACTIVITY_CHECKLIST)[number][0]
/** Items an outing may have no use for: marked "does not apply" instead of ticked. The rest are always answered. */
export const CHECKLIST_MAY_NOT_APPLY: readonly ChecklistKey[] = ['parentforms', 'coedconsidered', 'knivesappropriate', 'nutritionconsidered', 'medicationcollected', 'hygieneplanned', 'equipmentchecked', 'youthprepared', 'parentsbriefed', 'ageappropriate']
/** Answered by the tracker itself, never ticked: submitting the form is the notice, and the decision is the approval. */
export const CHECKLIST_BY_TRACKER: readonly ChecklistKey[] = ['gcnotified']
/** The checklist under the official form's headings (AAF vers 5.4), in its order. */
export const ACTIVITY_CHECKLIST_GROUPS: readonly (readonly [string, readonly ChecklistKey[]])[] = [
  ['Communication', ['parentsbriefed', 'gcnotified', 'parentforms']],
  ['Site', ['arearesearched', 'hygieneplanned', 'equipmentchecked', 'hazardsidentified']],
  ['Emergency planning', ['firstaidavailable', 'riskassessed', 'hospitallocated', 'emergencycollated']],
  ['Planning and program', ['bppfollowed', 'ageappropriate', 'nutritionconsidered', 'adultstrained', 'knivesappropriate', 'youthprepared', 'medicationcollected', 'coedconsidered', 'submitterincompliance']],
]
export const RISK_LABELS = { low: 'Low', medium: 'Medium', high: 'High' } as const
export const FORM_STATUS_LABELS = { draft: 'Draft', submitted: 'Waiting for approval', approved: 'Approved', returned: 'Sent back' } as const

export const FormStatus = Type.Union([Type.Literal('draft'), Type.Literal('submitted'), Type.Literal('approved'), Type.Literal('returned')])
export const Risk = Type.Union([Type.Literal('low'), Type.Literal('medium'), Type.Literal('high')])

export const ActivityForm = Type.Object({
  status: FormStatus,
  checklist: Type.Array(Type.String()),
  notApplicable: Type.Array(Type.String()),
  risk: Type.Union([Type.Null(), Risk]),
  program: Type.String(),
  transportation: Type.String(),
  leaderInCharge: Type.Union([Type.Null(), Type.Object({ id: Type.Integer(), name: Type.String() })]),
  needsConsent: Type.Boolean(),
  emergencyContact: Type.String(),
  international: Type.Boolean(),
  tripSummary: Type.String(),
  tourPermit: Type.Boolean(),
  twoScouter: Type.Boolean(),
  submitted: Type.Union([Type.Null(), Type.Object({ at: Type.String(), by: Type.String() })]),
  decided: Type.Union([Type.Null(), Type.Object({ at: Type.String(), by: Type.String(), note: Type.String() })]),
})
export type ActivityForm = Static<typeof ActivityForm>
/** What forms are headed with. */
export const TroopDetails = Type.Object({
  council: Type.String({ maxLength: 120 }), area: Type.String({ maxLength: 120 }), group: Type.String({ maxLength: 120 }), section: Type.String({ maxLength: 120 }),
})
export type TroopDetails = Static<typeof TroopDetails>
export const ActivityFormView = Type.Object({
  form: Type.Union([Type.Null(), ActivityForm]),
  may: Type.Object({ edit: Type.Boolean(), decide: Type.Boolean(), troop: Type.Boolean() }),
  /** The event as the form has it: as it was when submitted, otherwise as it is now. */
  event: Type.Object({ title: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), allDay: Type.Boolean(), location: Type.String() }),
  /** True when the event's date or place changed after the form was submitted. */
  eventChanged: Type.Boolean(),
  /** What a draft still needs before it can be submitted, for those who may edit it. */
  missing: Type.Array(Type.String()),
  heading: TroopDetails,
  /** Who is going (from the sign-ups, or as submitted). consent: null when none is needed from them. */
  attendees: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), kind: Type.String(), membershipNumber: Type.String(), /** A leader's first aid in date on the day, e.g. "Standard First Aid". */ firstAid: Type.String(), consent: Type.Union([Type.Null(), Type.Literal('signed'), Type.Literal('missing')]) })),
  /** For a new form: what the tracker already knows. Null for those who cannot edit. */
  suggested: Type.Union([Type.Null(), Type.Object({
    program: Type.String(), risk: Type.Union([Type.Null(), Risk]), nights: Type.Integer(),
    leaderInCharge: Type.Union([Type.Null(), Type.Integer()]), emergencyContact: Type.String(), transportation: Type.String(),
    /** Checklist items the tracker can show are done (or, with "notApplicable", have no use here), and why. */
    known: Type.Array(Type.Object({ key: Type.String(), why: Type.String(), notApplicable: Type.Boolean() })),
  })]),
})
export type ActivityFormView = Static<typeof ActivityFormView>
export const ActivityFormInput = Type.Object({
  checklist: Type.Array(Type.String({ pattern: '^[a-z]{1,40}$' }), { maxItems: 40 }),
  notApplicable: Type.Optional(Type.Array(Type.String({ pattern: '^[a-z]{1,40}$' }), { maxItems: 40 })),
  risk: Type.Union([Type.Null(), Risk]),
  program: Type.String({ maxLength: 20000 }),
  transportation: Type.String({ maxLength: 2000 }),
  leaderInCharge: Type.Union([Type.Null(), Type.Integer({ minimum: 1 })]),
  needsConsent: Type.Boolean(),
  emergencyContact: Type.String({ maxLength: 300 }),
  international: Type.Boolean(),
  tripSummary: Type.String({ maxLength: 5000 }),
  tourPermit: Type.Boolean(),
  twoScouter: Type.Boolean(),
})
export type ActivityFormInput = Static<typeof ActivityFormInput>
export const DecisionInput = Type.Object({ approve: Type.Boolean(), note: Type.String({ maxLength: 2000 }) })
export type DecisionInput = Static<typeof DecisionInput>
export const FormSummary = Type.Object({
  /** Carried over from ScoutsTracker, not submitted here. */
  imported: Type.Optional(Type.Boolean()), eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), status: FormStatus, risk: Type.Union([Type.Null(), Risk]) })
export type FormSummary = Static<typeof FormSummary>

// Parent consent forms.

export const CONSENT_STATEMENTS = [
  ['attending', 'I agree to my child taking part in this activity.'],
  ['voluntary', 'I understand taking part is voluntary and carries some risk.'],
  ['verified', 'The information here is correct, and I will tell the leaders if it changes.'],
] as const

export const ConsentDetails = Type.Object({
  medical: Type.String({ maxLength: 4000 }),
  emergencyName: Type.String({ maxLength: 200 }),
  emergencyPhone: Type.String({ maxLength: 60 }),
  youthPhone: Type.String({ maxLength: 60 }),
  address: Type.String({ maxLength: 400 }),
})
export type ConsentDetails = Static<typeof ConsentDetails>
export const ConsentInput = Type.Intersect([
  ConsentDetails,
  Type.Object({ agreed: Type.Array(Type.String({ pattern: '^[a-z]{1,20}$' }), { maxItems: 10 }), signerName: Type.String({ minLength: 1, maxLength: 200 }) }),
])
export type ConsentInput = Static<typeof ConsentInput>
const Signed = Type.Union([Type.Null(), Type.Object({ at: Type.String(), by: Type.String() })])
export const ConsentList = Type.Object({
  needed: Type.Boolean(),
  /** Leaders: every youth going or who came; a family: its own youth. */
  people: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), lastName: Type.String(), going: Type.Boolean(), signed: Signed })),
})
export type ConsentList = Static<typeof ConsentList>
export const ConsentView = Type.Object({
  member: Type.Object({ id: Type.Integer(), firstName: Type.String(), lastName: Type.String() }),
  signed: Signed,
  agreed: Type.Array(Type.String()),
  /** Filled in from what the tracker knows when nothing is signed yet. */
  details: ConsentDetails,
  may: Type.Object({ sign: Type.Boolean() }),
})
export type ConsentView = Static<typeof ConsentView>

// Messages and how people want to be reached.

export const SmsChoice = Type.Union([Type.Literal('none'), Type.Literal('urgent'), Type.Literal('all')])
export type SmsChoice = Static<typeof SmsChoice>
export const SMS_CHOICE_LABELS: Record<SmsChoice, string> = {
  none: 'Email only',
  urgent: 'Email, and a text when it is urgent',
  all: 'Email and a text every time',
}
/** The tracker's own event reminders: by email and (for those who take all texts) by text, by email only, or not at all. */
export const ReminderChoice = Type.Union([Type.Literal('on'), Type.Literal('email'), Type.Literal('off')])
export type ReminderChoice = Static<typeof ReminderChoice>
export const REMINDER_CHOICE_LABELS: Record<ReminderChoice, string> = { on: 'Yes, by email, and by text if I get all messages by text', email: 'Yes, by email only', off: 'No reminders' }
export const ContactChoice = Type.Object({
  email: Type.String(), sms: SmsChoice, phone: Type.String({ maxLength: 30 }), reminders: ReminderChoice,
  /** One email a day in place of one for each message. Urgent messages still come at once. */
  digest: Type.Boolean(),
  /** Texts and phone notifications wait for 7 a.m. when sent after 9 p.m. Urgent ones still come at once. */
  quiet: Type.Boolean(),
})
export type ContactChoice = Static<typeof ContactChoice>
export const ContactChoiceInput = Type.Object({ sms: SmsChoice, phone: Type.String({ maxLength: 30 }), reminders: Type.Optional(ReminderChoice), digest: Type.Optional(Type.Boolean()), quiet: Type.Optional(Type.Boolean()) })
/** Notifications on this phone or browser. */
export const PushState = Type.Object({ key: Type.String(), devices: Type.Integer() })
export type PushState = Static<typeof PushState>
export const PushSubscribeInput = Type.Object({
  endpoint: Type.String({ pattern: '^https://', maxLength: 1000 }),
  keys: Type.Object({ p256dh: Type.String({ maxLength: 200 }), auth: Type.String({ maxLength: 100 }) }),
  device: Type.Optional(Type.String({ maxLength: 80 })),
})
export type PushSubscribeInput = Static<typeof PushSubscribeInput>
export type ContactChoiceInput = Static<typeof ContactChoiceInput>

export const AudienceKind = Type.Union([
  Type.Literal('everyone'), Type.Literal('families'), Type.Literal('leaders'), Type.Literal('group'), Type.Literal('scouters'), Type.Literal('patrol'),
  Type.Literal('event_going'), Type.Literal('event_unanswered'), Type.Literal('list'), Type.Literal('members'),
])
export type AudienceKind = Static<typeof AudienceKind>
export const Audience = Type.Object({
  kind: AudienceKind,
  patrolId: Type.Optional(Type.Integer({ minimum: 1 })),
  eventId: Type.Optional(Type.Integer({ minimum: 1 })),
  listId: Type.Optional(Type.Integer({ minimum: 1 })),
  memberIds: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { maxItems: 500 })),
  /** People of the audience left out of this one message. */
  exceptIds: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { maxItems: 500 })),
})
export type Audience = Static<typeof Audience>
export const AUDIENCE_LABELS: Record<AudienceKind, string> = {
  everyone: 'Everyone', families: 'Scouts and their parents', leaders: 'Leaders', group: 'Commissioner and committee', scouters: 'Leaders, commissioner and committee', patrol: 'A patrol',
  event_going: 'Going to an event', event_unanswered: 'Not yet answered for an event', list: 'A saved list', members: 'Chosen people',
}

export const SMS_MAX = 300
export const MessageInput = Type.Object({
  audience: Audience,
  subject: Type.String({ minLength: 1, maxLength: 150 }),
  body: Type.String({ minLength: 1, maxLength: 20000 }),
  smsText: Type.String({ maxLength: SMS_MAX }),
  urgent: Type.Boolean(),
  /** An invitation: each email gets this event's answer links and its calendar file. */
  inviteEventId: Type.Optional(Type.Integer({ minimum: 1 })),
  /** How it goes out: by email and text (when left out), by email only, or by text only. */
  channels: Type.Optional(Type.Union([Type.Literal('both'), Type.Literal('email'), Type.Literal('sms')])),
})
export type MessageInput = Static<typeof MessageInput>

/** Who a message would reach, before it is sent. */
export const MessagePreview = Type.Object({
  label: Type.String(),
  people: Type.Integer(),
  emails: Type.Integer(),
  /** Texts if this message is not urgent, and if it is. */
  texts: Type.Integer(),
  textsIfUrgent: Type.Integer(),
  unreachable: Type.Array(Type.String()),
  /** Youth who would get it with no parent or guardian alongside: the section's other Scouters are copied. */
  alone: Type.Array(Type.String()),
  /** Everyone the audience names, those left out included, to tick and untick. */
  everyone: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String() })),
})
export type MessagePreview = Static<typeof MessagePreview>

export const DeliveryStatus = Type.Union([Type.Literal('held'), Type.Literal('test'), Type.Literal('queued'), Type.Literal('sent'), Type.Literal('failed'), Type.Literal('bounced')])
export type DeliveryStatus = Static<typeof DeliveryStatus>
export const DELIVERY_LABELS: Record<DeliveryStatus, string> = { held: 'Not sent (sending is off, or they are not on the pilot list)', test: 'Test only (in the test centre)', queued: 'Waiting', sent: 'Sent', failed: 'Failed', bounced: 'Bounced' }

export const MessageSummary = Type.Object({
  id: Type.Integer(), subject: Type.String(), audienceLabel: Type.String(), urgent: Type.Boolean(),
  sentAt: Type.String(), sentBy: Type.String(), emails: Type.Integer(), texts: Type.Integer(),
  /** True when nothing actually left: sending was off. */
  held: Type.Boolean(),
})
export type MessageSummary = Static<typeof MessageSummary>
export const MessageDetail = Type.Intersect([
  MessageSummary,
  Type.Object({
    body: Type.String(),
    smsText: Type.String(),
    deliveries: Type.Array(Type.Object({ channel: Type.Union([Type.Literal('email'), Type.Literal('sms')]), to: Type.String(), about: Type.String(), status: DeliveryStatus, detail: Type.String() })),
  }),
])
export type MessageDetail = Static<typeof MessageDetail>
/** Whether messages really go out, for the pages to say so. */
export const MessagingState = Type.Object({ sending: Type.Boolean(), test: Type.Boolean(), email: Type.Boolean(), sms: Type.Boolean(), /** A channel goes only to the pilot list: everyone else is held. */ pilot: Type.Boolean() })
export type MessagingState = Static<typeof MessagingState>

// Conversations between a family and the Scouter team.

export const ThreadStatus = Type.Union([Type.Literal('waiting'), Type.Literal('answered'), Type.Literal('closed')])
export type ThreadStatus = Static<typeof ThreadStatus>
export const ThreadSummary = Type.Object({
  id: Type.Integer(), subject: Type.String(), from: Type.String(), status: ThreadStatus, updatedAt: Type.String(), count: Type.Integer(),
})
export type ThreadSummary = Static<typeof ThreadSummary>
export const ThreadDetail = Type.Intersect([
  ThreadSummary,
  Type.Object({
    messages: Type.Array(Type.Object({ fromTeam: Type.Boolean(), author: Type.String(), body: Type.String(), at: Type.String() })),
    /** Whether the signed-in person is answering for the team. */
    team: Type.Boolean(),
  }),
])
export type ThreadDetail = Static<typeof ThreadDetail>
export const ThreadInput = Type.Object({ subject: Type.String({ minLength: 1, maxLength: 150 }), body: Type.String({ minLength: 1, maxLength: 10000 }) })
export type ThreadInput = Static<typeof ThreadInput>
export const ReplyInput = Type.Object({ body: Type.String({ minLength: 1, maxLength: 10000 }) })
export type ReplyInput = Static<typeof ReplyInput>

// The home page: what this person should look at now.

const HomeEvent = { eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), allDay: Type.Boolean(), location: Type.String() }
/** A sign-up sheet with places still open that the person, or their youth, could take. */
export const HomeSheet = Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), open: Type.Integer(), first: Type.Array(Type.Object({ title: Type.String(), left: Type.Integer() })) })
export type HomeSheet = Static<typeof HomeSheet>
/** An event for adults the person has not answered for. */
export const HomeAdultEvent = Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), allDay: Type.Boolean(), location: Type.String() })
export type HomeAdultEvent = Static<typeof HomeAdultEvent>
export const Home = Type.Object({
  sheets: Type.Optional(Type.Array(HomeSheet)),
  adultEvents: Type.Optional(Type.Array(HomeAdultEvent)),
  /** Events a family has not answered for, with the youth still to answer. */
  answers: Type.Array(Type.Object({
    ...HomeEvent, costCents: Type.Integer(), guestsAllowed: Type.Boolean(), costGuestCents: Type.Integer(),
    /** The badges the event works toward, and how many of its requirements each youth still needs. */
    badges: Type.Array(Type.String()),
    youth: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), /** What it costs this youth: their section may pay differently. */ costCents: Type.Integer(), need: Type.Integer() })),
  })),
  /** Consent forms a parent has yet to sign. */
  consents: Type.Array(Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), memberId: Type.Integer(), firstName: Type.String() })),
  /** What a scout says is done, for a parent to confirm. */
  confirm: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), badgeId: Type.String(), badgeName: Type.String(), requirementId: Type.String(), code: Type.String(), text: Type.String(), notes: Type.String() })),
  owing: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), cents: Type.Integer() })),
  /** A parent's own youth (a Scouter's too), for their progress. Empty for a youth. */
  children: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), section: Type.String(), sectionKey: Type.String() })),
  /** Events a youth came to and has not said how it went. */
  reviews: Type.Array(Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), memberId: Type.Integer(), firstName: Type.String() })),
  /** Conversations with a new answer from the team. */
  replies: Type.Array(Type.Object({ id: Type.Integer(), subject: Type.String() })),
  /** What is coming up, with the family's own answers. */
  upcoming: Type.Array(Type.Object({ ...HomeEvent, status: Type.String(), going: Type.Array(Type.String()) })),
  /** Events suggested by scouts: a scout's own, and for leaders who run the calendar those waiting for an answer. */
  proposals: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String(), by: Type.String(), status: Type.String(), note: Type.String(), eventId: Type.Union([Type.Null(), Type.Integer()]), toDecide: Type.Boolean() })),
  /** Leaders and the commissioner: null for families. Each part is null when it is not theirs to do. */
  team: Type.Union([Type.Null(), Type.Object({
    review: Type.Union([Type.Null(), Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), count: Type.Integer(), badgeId: Type.String() }))]),
    events: Type.Union([Type.Null(), Type.Array(Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), needs: Type.Array(Type.String()), to: Type.String() }))]),
    inbox: Type.Union([Type.Null(), Type.Array(Type.Object({ id: Type.Integer(), subject: Type.String(), from: Type.String() }))]),
    owing: Type.Union([Type.Null(), Type.Object({ people: Type.Integer(), cents: Type.Integer() })]),
    approve: Type.Union([Type.Null(), Type.Array(Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String() }))]),
    /** The commissioner and the committee: Scouter events to answer for, qualifications lapsing, incidents not yet reviewed. */
    group: Type.Union([Type.Null(), Type.Object({ invited: Type.Array(Type.Object({ ...HomeEvent, memberId: Type.Integer() })), lapsing: Type.Integer(), incidents: Type.Integer() })]),
  })]),
  /** A Scouter's other sections with something waiting: what the section in view does not show. */
  elsewhere: Type.Array(Type.Object({
    sectionId: Type.Integer(), key: Type.String(), name: Type.String(), youth: Type.String(),
    /** Pieces of badge work to review. */
    review: Type.Integer(),
    events: Type.Array(Type.Object({ eventId: Type.Integer(), title: Type.String(), startsAt: Type.String(), needs: Type.Array(Type.String()), to: Type.String() })),
    owing: Type.Union([Type.Null(), Type.Object({ people: Type.Integer(), cents: Type.Integer() })]),
    /** Suggested events waiting for an answer. */
    proposals: Type.Integer(),
  })),
})
export type Home = Static<typeof Home>

// People who can sign in.

export const PERMISSION_LABELS: Record<Permission, string> = {
  administer: 'Manage sign-ins, members and troop details',
  basic: 'See the whole roster',
  private: 'See medical and contact details',
  money: 'Record payments and see balances',
  schedule: 'Add and change events, take attendance, fill in forms',
  badges: 'Sign off requirements and award badges',
  messages: 'Send messages and answer families',
  it: 'IT: set up how email and texts are sent',
  tester: 'Testing: use the role switcher, which can see everything while it is on',
  studio: 'Studio: ask for changes to the tracker and publish them for everyone',
  senior: 'Senior Scouter',
}
export const ROLE_NAMES: Record<Role, string> = { leader: 'Leader', parent: 'Parent', youth: 'Youth', commissioner: 'Group Commissioner', committee: 'Group Committee' }
export const PersonRow = Type.Object({
  id: Type.Integer(), email: Type.String(), name: Type.String(), role: Role, active: Type.Boolean(),
  member: Type.Union([Type.Null(), Type.Object({ id: Type.Integer(), name: Type.String() })]),
  permissions: Type.Array(Type.String()),
  /** Other addresses this person signs in with. */
  otherEmails: Type.Array(Type.String()),
})
export type PersonRow = Static<typeof PersonRow>
export const PersonInput = Type.Object({
  email: Type.String({ format: 'email', maxLength: 200 }),
  name: Type.String({ minLength: 1, maxLength: 120 }),
  role: Role,
  /** The roster member this person is; 0 for none. */
  memberId: Type.Integer({ minimum: 0 }),
  permissions: Type.Array(Type.String({ maxLength: 20 }), { maxItems: 10 }),
  active: Type.Boolean(),
  /** Other addresses this person signs in with. Left out, they stay as they are. */
  otherEmails: Type.Optional(Type.Array(Type.String({ format: 'email', maxLength: 200 }), { maxItems: 5 })),
})
export type PersonInput = Static<typeof PersonInput>

// The test centre: everything that would go out or come in, while nothing really does.

export const WireItem = Type.Object({
  id: Type.Integer(), direction: Type.Union([Type.Literal('out'), Type.Literal('in')]), channel: Type.Union([Type.Literal('email'), Type.Literal('sms')]),
  /** The address or number, in full only for those who may see private details. */
  who: Type.String(), about: Type.String(), subject: Type.String(), body: Type.String(), at: Type.String(),
  messageId: Type.Union([Type.Null(), Type.Integer()]), threadId: Type.Union([Type.Null(), Type.Integer()]), replyTo: Type.Union([Type.Null(), Type.Integer()]),
  attachmentName: Type.String(), attachment: Type.String(),
})
export type WireItem = Static<typeof WireItem>
export const WireReply = Type.Object({ body: Type.String({ minLength: 1, maxLength: 5000 }) })
export type WireReply = Static<typeof WireReply>

// Lists to print or take along.

export const EmergencyList = Type.Object({
  event: Type.Object({ id: Type.Integer(), title: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), allDay: Type.Boolean(), location: Type.String(), pin: Type.Union([Type.Null(), Spot]) }),
  scouterInCharge: Type.String(),
  emergencyContact: Type.String(),
  firstAiders: Type.String(), hospital: Type.String(), meetingPoint: Type.String(),
  people: Type.Array(Type.Object({
    memberId: Type.Integer(), name: Type.String(), kind: Type.String(), patrol: Type.String(), birthdate: Type.Union([Type.Null(), Type.String()]),
    phones: Type.Array(Type.String()), address: Type.Array(Type.String()), allergies: Type.Array(Type.String()), diet: Type.Array(Type.String()), health: Type.Array(Type.String()),
    familyEmails: Type.Array(Type.String()),
  })),
})
export type EmergencyList = Static<typeof EmergencyList>
/** Hospitals near a place, nearest first, as the crow flies; "spot" is where the map put the place. */
export const Hospitals = Type.Object({
  found: Type.String(), spot: Spot,
  hospitals: Type.Array(Type.Object({ name: Type.String(), address: Type.String(), phone: Type.String(), km: Type.Number(), emergency: Type.Boolean(), lat: Type.Number(), lon: Type.Number() })),
})
export type Hospitals = Static<typeof Hospitals>
/** The way by road from one spot to another, a line per turn. */
export const Directions = Type.Object({ km: Type.Number(), minutes: Type.Integer(), steps: Type.Array(Type.String()), line: Type.Array(Type.Tuple([Type.Number(), Type.Number()])) })
export type Directions = Static<typeof Directions>
/** The troop's own list of risks to pick from. An empty list brings back the one the site comes with. */
export const RiskList = Type.Object({ risks: Type.Array(EventRisk, { maxItems: 40 }), own: Type.Boolean() })
export type RiskList = Static<typeof RiskList>
export const RiskListInput = Type.Object({ risks: Type.Array(EventRisk, { maxItems: 40 }) })
export type RiskListInput = Static<typeof RiskListInput>
/** What printed documents are headed with. */
const PlanWords = { contacts: Type.String({ maxLength: 2000 }), procedures: Type.String({ maxLength: 6000 }), communications: Type.String({ maxLength: 3000 }), kits: Type.String({ maxLength: 1000 }) }
export const Documents = Type.Object({ name: Type.String({ maxLength: 100 }), numbers: Type.String({ maxLength: 500 }), ownLogo: Type.Boolean(), ...PlanWords })
export type Documents = Static<typeof Documents>
export const DocumentsInput = Type.Object({ name: Type.String({ maxLength: 100 }), numbers: Type.String({ maxLength: 500 }), ...PlanWords })
export type DocumentsInput = Static<typeof DocumentsInput>
export const LOGO_MAX_BYTES = 1024 * 1024
/** A season: what was done, of what kinds, toward which Program Areas, and how it went. */
export const SeasonReport = Type.Object({
  from: Type.String(), to: Type.String(),
  events: Type.Integer(),
  byKind: Type.Array(Type.Object({ kind: Type.String(), n: Type.Integer() })),
  byArea: Type.Array(Type.Object({ area: Type.String(), n: Type.Integer() })),
  untagged: Type.Integer(),
  led: Type.Object({ youth: Type.Integer(), shared: Type.Integer(), scouter: Type.Integer(), unknown: Type.Integer() }),
  youth: Type.Integer(),
  attendances: Type.Integer(),
  nights: Type.Integer(), hikes: Type.Integer(), serviceHours: Type.Number(),
  signedOff: Type.Integer(),
  awards: Type.Array(Type.Object({ name: Type.String(), n: Type.Integer() })),
  reviewed: Type.Integer(),
  rating: Type.Union([Type.Null(), Type.Number()]),
  list: Type.Array(Type.Object({
    id: Type.Integer(), title: Type.String(), kind: Type.String(), startsAt: Type.String(), endsAt: Type.Union([Type.Null(), Type.String()]), allDay: Type.Boolean(),
    areas: Type.Array(Type.String()), ledBy: Type.String(), lead: Type.String(), aims: Type.String(), badges: Type.Array(Type.String()),
    came: Type.Integer(), nights: Type.Integer(), review: Type.String(),
    rating: Type.Union([Type.Null(), Type.Number()]), ratings: Type.Integer(),
    quotes: Type.Array(Type.Object({ firstName: Type.String(), text: Type.String() })),
  })),
})
export type SeasonReport = Static<typeof SeasonReport>

export const AttendanceReport = Type.Object({
  events: Type.Array(Type.Object({ id: Type.Integer(), title: Type.String(), kind: Type.String(), startsAt: Type.String() })),
  members: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), kind: Type.String(), active: Type.Boolean(), came: Type.Array(Type.Integer()) })),
})
export type AttendanceReport = Static<typeof AttendanceReport>

// The badge box: stock, what has been awarded, what has been handed out, what to order.

export const Inventory = Type.Object({
  badges: Type.Array(Type.Object({
    badgeId: Type.String(), name: Type.String(), type: Type.String(), hasImage: Type.Boolean(),
    onHand: Type.Integer(), minimum: Type.Integer(),
    /** Awarded and not yet handed out. */
    owed: Type.Integer(),
    handedOut: Type.Integer(),
    /** owed + minimum - onHand, never below 0. */
    toOrder: Type.Integer(),
  })),
  /** Handed out in the last 60 days, newest first: each can be undone. */
  recent: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), badgeId: Type.String(), badgeName: Type.String(), handedOn: Type.String(), by: Type.String() })),
  /** Every requirement done and not yet awarded: for each active youth of the section. */
  ready: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), badgeId: Type.String(), badgeName: Type.String() })),
  /** Each award waiting to be handed out. */
  waiting: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), badgeId: Type.String(), badgeName: Type.String(), awardedOn: Type.String(), inStock: Type.Boolean() })),
})
export type Inventory = Static<typeof Inventory>
export const StockInput = Type.Object({ onHand: Type.Integer({ minimum: 0, maximum: 10000 }), minimum: Type.Integer({ minimum: 0, maximum: 10000 }) })
export type StockInput = Static<typeof StockInput>
export const HandOutInput = Type.Object({
  on: Type.String({ format: 'date' }),
  awards: Type.Array(Type.Object({ memberId: Type.Integer({ minimum: 1 }), badgeId: Type.String({ maxLength: 80 }) }), { minItems: 1, maxItems: 500 }),
})
export type HandOutInput = Static<typeof HandOutInput>

/** The wall chart: each youth's stage in each Outdoor Adventure Skill, and how many other badges they hold. */
export const WallChart = Type.Object({
  skills: Type.Array(Type.String()),
  youth: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), group: Type.String(), stages: Type.Array(Type.Integer()), others: Type.Integer() })),
})
export type WallChart = Static<typeof WallChart>

// Files attached to an event.

export const FileAudience = Type.Union([Type.Literal('everyone'), Type.Literal('leaders')])
export type FileAudience = Static<typeof FileAudience>
export const EventFile = Type.Object({ fileId: Type.Integer(), name: Type.String(), type: Type.String(), bytes: Type.Integer(), audience: FileAudience })
export type EventFile = Static<typeof EventFile>
export const EventFiles = Type.Object({ files: Type.Array(EventFile), may: Type.Object({ change: Type.Boolean() }) })
export type EventFiles = Static<typeof EventFiles>
export const EventFileInput = Type.Object({ name: Type.String({ minLength: 1, maxLength: 150 }), audience: FileAudience })
export type EventFileInput = Static<typeof EventFileInput>
export const FILE_MAX_BYTES = 15 * 1024 * 1024

// Qualifications: what leaders and helpers hold, and the screening every Scouter needs.

export const QualificationType = Type.Object({
  id: Type.Integer(), name: Type.String(), short: Type.String(), category: Type.String(),
  /** Years it lasts; 0 when it does not run out. */
  termYears: Type.Integer(), required: Type.Boolean(), retired: Type.Boolean(),
})
export type QualificationType = Static<typeof QualificationType>
export const QualificationTypeInput = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100 }), short: Type.String({ maxLength: 12 }), category: Type.String({ maxLength: 40 }),
  termYears: Type.Integer({ minimum: 0, maximum: 20 }), required: Type.Boolean(), retired: Type.Boolean(),
})
export type QualificationTypeInput = Static<typeof QualificationTypeInput>
export const Qualifications = Type.Object({
  types: Type.Array(QualificationType),
  people: Type.Array(Type.Object({
    memberId: Type.Integer(), name: Type.String(), kind: Type.String(), active: Type.Boolean(),
    held: Type.Array(Type.Object({ qualificationId: Type.Integer(), expiresOn: Type.Union([Type.Null(), Type.String()]), notes: Type.String() })),
  })),
  may: Type.Object({ change: Type.Boolean() }),
})
export type Qualifications = Static<typeof Qualifications>
/** Is each active Scouter ready to work with youth: registered, and holding what every Scouter must, in date. */
export const Readiness = Type.Object({
  /** What every Scouter must hold (the qualification types marked "required"). */
  required: Type.Array(Type.Object({ short: Type.String(), name: Type.String() })),
  people: Type.Array(Type.Object({
    memberId: Type.Integer(), name: Type.String(),
    /** What MyScouts said at the last import; null when there has been none for them. */
    registration: Type.Union([Type.Null(), Type.Object({ status: Type.String(), seenOn: Type.String() })]),
    /** One for each required qualification, in the order of "required". soon: runs out within 60 days. */
    items: Type.Array(Type.Object({ state: Type.Union([Type.Literal('ok'), Type.Literal('soon'), Type.Literal('expired'), Type.Literal('missing')]), expiresOn: Type.Union([Type.Null(), Type.String()]) })),
    ready: Type.Boolean(),
  })),
})
export type Readiness = Static<typeof Readiness>
export const HeldInput = Type.Object({ expiresOn: Type.Union([Type.Null(), Type.String({ format: 'date' })]), notes: Type.String({ maxLength: 300 }) })
export type HeldInput = Static<typeof HeldInput>

// More reports.

/** A counted requirement over a stretch of dates: volunteer hours, nights at camp… */
export const TallyReport = Type.Object({
  /** Adults who came to events between the dates: their hours on shifts, or the event's own number where they were on none. */
  adults: Type.Optional(Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), events: Type.Integer(), hours: Type.Number() }))),
  /** The counted requirements that have entries, to choose from. */
  kinds: Type.Array(Type.Object({ requirementId: Type.String(), label: Type.String() })),
  requirementId: Type.String(),
  members: Type.Array(Type.Object({
    memberId: Type.Integer(), name: Type.String(), active: Type.Boolean(),
    /** Added within the dates asked for. */
    inRange: Type.Number(),
    /** The count as it stands today. */
    total: Type.Number(),
    entries: Type.Array(Type.Object({ day: Type.String(), amount: Type.Number(), set: Type.Boolean(), notes: Type.String(), eventId: Type.Union([Type.Null(), Type.Integer()]), eventTitle: Type.Union([Type.Null(), Type.String()]) })),
  })),
})
export type TallyReport = Static<typeof TallyReport>
export const AwardReport = Type.Array(Type.Object({
  badgeId: Type.String(), badgeName: Type.String(),
  awards: Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), day: Type.String(), handedOut: Type.Boolean() })),
}))
export type AwardReport = Static<typeof AwardReport>
/** What each member was charged (events starting in the dates) and paid (payments dated in them). */
export const MoneyReport = Type.Array(Type.Object({ memberId: Type.Integer(), name: Type.String(), kind: Type.String(), chargedCents: Type.Integer(), paidCents: Type.Integer() }))
export type MoneyReport = Static<typeof MoneyReport>

// Saved lists of people, and messages kept to start from.

export const MemberList = Type.Object({ id: Type.Integer(), name: Type.String(), memberIds: Type.Array(Type.Integer()) })
export type MemberList = Static<typeof MemberList>
export const MemberListInput = Type.Object({ name: Type.String({ minLength: 1, maxLength: 60 }), memberIds: Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, maxItems: 500 }) })
export type MemberListInput = Static<typeof MemberListInput>
export const MessageTemplate = Type.Object({ id: Type.Integer(), name: Type.String(), subject: Type.String(), body: Type.String(), smsText: Type.String() })
export type MessageTemplate = Static<typeof MessageTemplate>
export const MessageTemplateInput = Type.Object({ name: Type.String({ minLength: 1, maxLength: 60 }), subject: Type.String({ maxLength: 150 }), body: Type.String({ maxLength: 20000 }), smsText: Type.String({ maxLength: SMS_MAX }) })
export type MessageTemplateInput = Static<typeof MessageTemplateInput>

// Leaders' notes on a member, a member's photo, and the year's roll-over.

export const MemberNote = Type.Object({ id: Type.Integer(), body: Type.String(), by: Type.String(), at: Type.String() })
export type MemberNote = Static<typeof MemberNote>
export const MemberNoteInput = Type.Object({ body: Type.String({ minLength: 1, maxLength: 4000 }) })
export const PHOTO_MAX_BYTES = 600 * 1024
export const RollOverInput = Type.Object({
  on: Type.String({ format: 'date' }),
  changes: Type.Array(Type.Object({ memberId: Type.Integer({ minimum: 1 }), status: Type.Union([Type.Literal('moved_up'), Type.Literal('withdrawn'), Type.Literal('transferred')]) }), { minItems: 1, maxItems: 300 }),
})
export type RollOverInput = Static<typeof RollOverInput>

// IT: how email and texts are sent. Secrets go in and are never sent back out.

export const SendingAudience = Type.Union([Type.Literal('off'), Type.Literal('pilot'), Type.Literal('everyone')])
export type SendingAudience = Static<typeof SendingAudience>
const Saved = { enabled: Type.Boolean(), hasSecret: Type.Boolean(), updatedAt: Type.Union([Type.Null(), Type.String()]), updatedBy: Type.String() }
export const SendingSetup = Type.Object({
  /** This copy of the tracker is in test mode: nothing is ever really sent from it. */
  test: Type.Boolean(),
  twilio: Type.Object({ accountSid: Type.String(), apiKeySid: Type.String(), from: Type.String(), ...Saved }),
  sendgrid: Type.Object({ fromEmail: Type.String(), fromName: Type.String(), replyTo: Type.String(), ...Saved }),
  /** Amazon: SES for email, End User Messaging for texts. useEmail and useSms say which it takes over. */
  amazon: Type.Object({ accessKeyId: Type.String(), region: Type.String(), fromEmail: Type.String(), fromName: Type.String(), replyTo: Type.String(), smsFrom: Type.String(), smsIn: Type.String(), useEmail: Type.Boolean(), useSms: Type.Boolean(), ...Saved }),
  /** Who sends each channel right now: a provider's name, or '' when it is off. */
  via: Type.Object({ email: Type.String(), sms: Type.String() }),
  /** The one provider chosen for both channels: Amazon, or Twilio (with SendGrid for email). */
  provider: Type.Union([Type.Literal('amazon'), Type.Literal('twilio')]),
  /** Who really receives each channel, and the pilot list for it. */
  email: Type.Object({ audience: SendingAudience, pilot: Type.Array(Type.String()) }),
  sms: Type.Object({ audience: SendingAudience, pilot: Type.Array(Type.String()) }),
  /** Held back in the last week because the person is not on the pilot list. */
  held: Type.Integer(),
  waiting: Type.Integer(),
  failures: Type.Array(Type.Object({ channel: Type.String(), to: Type.String(), error: Type.String(), at: Type.String() })),
})
export type SendingSetup = Static<typeof SendingSetup>
export const TwilioInput = Type.Object({
  accountSid: Type.String({ maxLength: 60 }), apiKeySid: Type.String({ maxLength: 60 }), secret: Type.String({ maxLength: 200 }),
  from: Type.String({ maxLength: 60 }), enabled: Type.Boolean(),
})
export type TwilioInput = Static<typeof TwilioInput>
export const SendGridInput = Type.Object({
  secret: Type.String({ maxLength: 200 }), fromEmail: Type.String({ maxLength: 200 }), fromName: Type.String({ maxLength: 100 }),
  replyTo: Type.String({ maxLength: 200 }), enabled: Type.Boolean(),
})
export type SendGridInput = Static<typeof SendGridInput>
export const AmazonInput = Type.Object({
  accessKeyId: Type.String({ maxLength: 60 }), secret: Type.String({ maxLength: 200 }), region: Type.String({ maxLength: 30 }),
  fromEmail: Type.String({ maxLength: 200 }), fromName: Type.String({ maxLength: 100 }), replyTo: Type.String({ maxLength: 200 }),
  /** A number, sender ID or pool to send texts from. */
  smsFrom: Type.String({ maxLength: 200 }),
  useEmail: Type.Boolean(), useSms: Type.Boolean(), enabled: Type.Boolean(),
})
export type AmazonInput = Static<typeof AmazonInput>
/** The whole IT page, saved in one go. An empty secret keeps the one already saved. */
export const SendingInput = Type.Object({
  provider: Type.Union([Type.Literal('amazon'), Type.Literal('twilio')]),
  amazon: Type.Object({ accessKeyId: Type.String({ maxLength: 60 }), secret: Type.String({ maxLength: 200 }), region: Type.String({ maxLength: 30 }), smsFrom: Type.String({ maxLength: 200 }), smsIn: Type.Optional(Type.String({ maxLength: 300 })) }),
  twilio: Type.Object({ accountSid: Type.String({ maxLength: 60 }), apiKeySid: Type.String({ maxLength: 60 }), secret: Type.String({ maxLength: 200 }), from: Type.String({ maxLength: 60 }) }),
  sendgridSecret: Type.String({ maxLength: 200 }),
  email: Type.Object({ audience: SendingAudience, fromEmail: Type.String({ maxLength: 200 }), fromName: Type.String({ maxLength: 100 }), replyTo: Type.String({ maxLength: 200 }), pilot: Type.Array(Type.String({ maxLength: 200 }), { maxItems: 100 }) }),
  sms: Type.Object({ audience: SendingAudience, pilot: Type.Array(Type.String({ maxLength: 40 }), { maxItems: 100 }) }),
})
export type SendingInput = Static<typeof SendingInput>
export const SendingResult = Type.Object({ ok: Type.Boolean(), detail: Type.String() })
export type SendingResult = Static<typeof SendingResult>
export const SendingTry = Type.Object({ channel: Type.Union([Type.Literal('email'), Type.Literal('sms')]), to: Type.String({ minLength: 3, maxLength: 200 }) })
export type SendingTry = Static<typeof SendingTry>

// A member's sign-ins, managed on the member's page: their own, and for a youth the family's.

export const MemberAccess = Type.Object({
  /** The member's own sign-in, if any. */
  own: Type.Union([Type.Null(), Type.Object({ id: Type.Integer(), email: Type.String(), active: Type.Boolean(), permissions: Type.Array(Type.String()), me: Type.Boolean() })]),
  /** What their sign-in is, from what they are on the roster. */
  role: Role,
  /** A youth's family addresses: each sees this youth. */
  family: Type.Array(Type.Object({ email: Type.String(), name: Type.String(), active: Type.Boolean(), signIn: Type.Boolean(), others: Type.Array(Type.String()) })),
})
export type MemberAccess = Static<typeof MemberAccess>
export const OwnAccessInput = Type.Object({
  email: Type.String({ format: 'email', maxLength: 200 }), active: Type.Boolean(),
  permissions: Type.Array(Type.String({ maxLength: 20 }), { maxItems: 10 }),
})
export type OwnAccessInput = Static<typeof OwnAccessInput>
export const FamilyAccessInput = Type.Object({ email: Type.String({ format: 'email', maxLength: 200 }), name: Type.String({ maxLength: 120 }), active: Type.Boolean() })
export type FamilyAccessInput = Static<typeof FamilyAccessInput>

// The Group Commissioner and the Group Committee: the troop at a glance, and incidents.

const GroupEvent = { eventId: Type.Integer(), title: Type.String(), startsAt: Type.String() }
export const GroupOverview = Type.Object({
  numbers: Type.Object({ youth: Type.Integer(), leaders: Type.Integer(), patrols: Type.Integer() }),
  /** Scouters' qualifications that have run out, run out within 60 days, or are required and missing. */
  lapsing: Type.Array(Type.Object({ name: Type.String(), what: Type.String(), expiresOn: Type.Union([Type.Null(), Type.String()]), state: Type.Union([Type.Literal('expired'), Type.Literal('soon'), Type.Literal('missing')]) })),
  /** Totals only, since September 1; what is owing now is every balance together. */
  money: Type.Object({
    since: Type.String(), chargedCents: Type.Integer(), receivedCents: Type.Integer(), owingCents: Type.Integer(), peopleOwing: Type.Integer(),
    events: Type.Array(Type.Object({ ...GroupEvent, chargedCents: Type.Integer(), receivedCents: Type.Integer() })),
  }),
  coming: Type.Array(Type.Object({ ...GroupEvent, youth: Type.Integer(), leaders: Type.Integer(), form: Type.Union([Type.Null(), Type.String()]), overnight: Type.Boolean() })),
  past: Type.Array(Type.Object({ ...GroupEvent, youth: Type.Integer(), leaders: Type.Integer() })),
  decisions: Type.Array(Type.Object({ ...GroupEvent, status: Type.String(), decidedAt: Type.String(), by: Type.String(), note: Type.String(), mine: Type.Boolean() })),
})
export type GroupOverview = Static<typeof GroupOverview>

export const INCIDENT_KINDS = ['injury', 'illness', 'near_miss', 'behaviour', 'property', 'other'] as const
export const INCIDENT_LABELS: Record<(typeof INCIDENT_KINDS)[number], string> = { injury: 'Injury', illness: 'Illness', near_miss: 'Near miss', behaviour: 'Behaviour', property: 'Property or equipment', other: 'Other' }
const IncidentKind = Type.Union([Type.Literal('injury'), Type.Literal('illness'), Type.Literal('near_miss'), Type.Literal('behaviour'), Type.Literal('property'), Type.Literal('other')])
export const Incidents = Type.Object({
  /** report: the printable report, for the Group Committee. */
  may: Type.Object({ record: Type.Boolean(), review: Type.Boolean(), report: Type.Boolean() }),
  incidents: Type.Array(Type.Object({
    id: Type.Integer(), happenedOn: Type.String(), eventId: Type.Union([Type.Null(), Type.Integer()]), eventTitle: Type.String(), kind: IncidentKind, title: Type.String(), what: Type.String(), action: Type.String(),
    reportedBy: Type.String(), createdAt: Type.String(), reviewedAt: Type.Union([Type.Null(), Type.String()]), reviewedBy: Type.String(), reviewNote: Type.String(),
  })),
})
export type Incidents = Static<typeof Incidents>
export const IncidentInput = Type.Object({
  happenedOn: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), eventId: Type.Optional(Type.Union([Type.Null(), Type.Integer({ minimum: 1 })])), kind: IncidentKind,
  title: Type.String({ minLength: 1, maxLength: 150 }), what: Type.String({ minLength: 1, maxLength: 10000 }), action: Type.String({ maxLength: 10000 }),
})
export type IncidentInput = Static<typeof IncidentInput>
export const IncidentReview = Type.Object({ note: Type.String({ maxLength: 5000 }) })
export type IncidentReview = Static<typeof IncidentReview>

// The IT page's import from ScoutsTracker: the server signs in with what is typed, copies, shows what would change, then loads it.

export const IMPORT_SECTIONS = ['beavers', 'cubs', 'scouts', 'venturers', 'rovers', 'group'] as const
const ImportSection = Type.Union([Type.Literal('beavers'), Type.Literal('cubs'), Type.Literal('scouts'), Type.Literal('venturers'), Type.Literal('rovers'), Type.Literal('group')])
export const ImportStart = Type.Object({
  email: Type.String({ minLength: 3, maxLength: 200 }),
  password: Type.String({ minLength: 1, maxLength: 200 }),
  pin: Type.String({ pattern: '^\\d{3,12}$' }),
  /** The person accepts ScoutsTracker's terms of service; the copy presses Accept for them if it is asked. */
  acceptTerms: Type.Literal(true),
  sections: Type.Array(ImportSection, { minItems: 1, maxItems: 6, uniqueItems: true }),
})
export type ImportStart = Static<typeof ImportStart>
export const ImportRetry = Type.Object({ section: ImportSection, pin: Type.String({ pattern: '^\\d{3,12}$' }) })
export type ImportRetry = Static<typeof ImportRetry>
const ImportCounts = Type.Array(Type.Object({ section: Type.String(), counts: Type.Array(Type.Object({ what: Type.String(), n: Type.Integer() })) }))
export const ImportState = Type.Object({
  /** Off unless the server was built with the browser and ST_IMPORT=on. */
  enabled: Type.Boolean(),
  /** idle: nothing under way. copying: reading ScoutsTracker. ready: copied, what would change is shown. loading: writing it. done, failed: the last run's end. */
  stage: Type.Union([Type.Literal('idle'), Type.Literal('copying'), Type.Literal('ready'), Type.Literal('loading'), Type.Literal('done'), Type.Literal('failed')]),
  startedBy: Type.String(),
  startedAt: Type.Union([Type.Null(), Type.String()]),
  endedAt: Type.Union([Type.Null(), Type.String()]),
  /** One line saying what is happening now, or how it ended. */
  now: Type.String(),
  sections: Type.Array(Type.Object({
    key: ImportSection,
    /** waiting, copying, copied; pin: its PIN was refused; no-pin: its login has none; failed; loading, loaded. */
    status: Type.Union([Type.Literal('waiting'), Type.Literal('copying'), Type.Literal('copied'), Type.Literal('pin'), Type.Literal('no-pin'), Type.Literal('failed'), Type.Literal('loading'), Type.Literal('loaded')]),
    line: Type.String(),
  })),
  /** Whether a section whose PIN was refused can still be tried with another (the sign-in is still in memory). */
  canRetry: Type.Boolean(),
  /** What loading would change, by section: shown before anything is written. */
  preview: Type.Union([Type.Null(), ImportCounts]),
  /** What loading did. */
  result: Type.Union([Type.Null(), ImportCounts]),
  problem: Type.String(),
})
export type ImportState = Static<typeof ImportState>

export const ImportsSummary = Type.Object({ scoutsTrackerLoadedAt: Type.Union([Type.Null(), Type.String()]), myScoutsLoadedAt: Type.Union([Type.Null(), Type.String()]), toDecide: Type.Integer() })
export type ImportsSummary = Static<typeof ImportsSummary>

// IT: the import from MyScouts (Scouts Canada's register).
export const MyScoutsStart = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 200 }),
  password: Type.String({ minLength: 1, maxLength: 200 }),
  /** check: copy the reports the import reads and show what loading would change. scan: copy every report this sign-in is offered and keep the copy on the server for review; nothing can be loaded from it. */
  mode: Type.Union([Type.Literal('check'), Type.Literal('scan')]),
  /** Keep this sign-in (sealed) for the daily update, once MyScouts has accepted it. */
  keep: Type.Optional(Type.Boolean()),
})
export type MyScoutsStart = Static<typeof MyScoutsStart>
const MyScoutsFound = Type.Object({
  counts: Type.Array(Type.Object({ what: Type.String(), n: Type.Integer() })),
  /** People, or courses, a person should look at: nothing is done about them. */
  lists: Type.Array(Type.Object({ what: Type.String(), names: Type.Array(Type.String()) })),
})
export const MyScoutsState = Type.Object({
  /** Off unless the server was built with the browser and MYSCOUTS_IMPORT=on. */
  enabled: Type.Boolean(),
  /** idle: nothing under way. copying: reading MyScouts. ready: copied, what would change is shown. loading: writing it. done, saved (a scan kept for review), failed: the last run's end. */
  stage: Type.Union([Type.Literal('idle'), Type.Literal('copying'), Type.Literal('ready'), Type.Literal('loading'), Type.Literal('done'), Type.Literal('saved'), Type.Literal('failed')]),
  mode: Type.Union([Type.Literal('check'), Type.Literal('scan')]),
  startedBy: Type.String(),
  startedAt: Type.Union([Type.Null(), Type.String()]),
  endedAt: Type.Union([Type.Null(), Type.String()]),
  /** One line saying what is happening now, or how it ended. */
  now: Type.String(),
  reports: Type.Array(Type.Object({ name: Type.String(), ok: Type.Boolean(), line: Type.String() })),
  /** The groups and sections this sign-in can report on, as MyScouts names them. */
  orgs: Type.Array(Type.String()),
  preview: Type.Union([Type.Null(), MyScoutsFound]),
  result: Type.Union([Type.Null(), MyScoutsFound]),
  problem: Type.String(),
  /** Differences from the last load that someone has yet to settle. */
  decisions: Type.Array(Type.Object({ id: Type.Integer(), kind: Type.Union([Type.Literal('tracker_only'), Type.Literal('myscouts_only'), Type.Literal('not_active'), Type.Literal('status')]), name: Type.String(), memberId: Type.Union([Type.Null(), Type.Integer()]), section: Type.String(), says: Type.String() })),
  /** Sign-ins kept for the daily update. The user name is shown only by its first letters; the password never. */
  saved: Type.Array(Type.Object({
    id: Type.Integer(), name: Type.String(), savedBy: Type.String(), savedAt: Type.String(),
    lastRunAt: Type.Union([Type.Null(), Type.String()]),
    /** Null until its first daily run. */
    lastOk: Type.Union([Type.Null(), Type.Boolean()]),
    lastSays: Type.String(),
    /** MyScouts refused it: not tried again until saved anew. */
    paused: Type.Boolean(),
  })),
  /** Scans kept on the server for review, newest first. */
  scans: Type.Array(Type.Object({ id: Type.String(), savedAt: Type.String(), by: Type.String(), reports: Type.Integer(), rows: Type.Integer() })),
})
export type MyScoutsState = Static<typeof MyScoutsState>
/** inactive: they have left (tracker_only). add: add them to the tracker (myscouts_only). leave: leave it as it is, and do not ask again. */
export const MyScoutsDecide = Type.Object({ action: Type.Union([Type.Literal('inactive'), Type.Literal('add'), Type.Literal('leave')]) })
export type MyScoutsDecide = Static<typeof MyScoutsDecide>
