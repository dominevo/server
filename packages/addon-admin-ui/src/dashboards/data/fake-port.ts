/**
 * The dashboards of a hub in memory, for the specs and the screenshots.
 * It decides access, revisions and refusals as the hub does.
 */
import {
  DASHBOARDS_PER_OWNER,
  type DashboardChip,
  type DashboardContent,
  DashboardContentSchema,
  type DashboardDeviceUse,
  type DashboardPage,
  type DashboardWidget,
  devicesOfDashboard,
  secondFieldOf,
  newAutoWidgets,
  PageLayoutSchema,
  unreadableAutoWidgets,
} from '@dominevo/types/client'
import {
  type Dashboard,
  type DashboardAccess,
  type DashboardGrant,
  type DashboardInvalid,
  type DashboardPerson,
  type DashboardRefused,
  type DashboardSummary,
  type DashboardsPort,
  type DashboardVerdict,
} from './port'

export interface FakePerson {
  readonly id: string
  /** Owner of every dashboard, and reaches every device. */
  readonly admin?: boolean
  readonly name?: string
  /** What the person may do on their own, by device id; a device left out is not visible to them. */
  readonly reach?: ReadonlyMap<number, DashboardDeviceUse>
}

export interface FakePortSeed {
  readonly people: readonly FakePerson[]
  /** Who calls: the id of one of `people`. */
  readonly caller: string
  readonly now?: () => number
  /** What every condition of a widget is; not known unless a spec says so. */
  readonly judge?: (widgetId: string) => DashboardVerdict
}

export interface FakeDashboardsPort extends DashboardsPort {
  /** The same hub, called by somebody else. */
  readonly as: (userId: string) => FakeDashboardsPort
}

interface StoredDashboard extends Omit<Dashboard, 'access'> {
  readonly grants: readonly DashboardGrant[]
}

const NOT_FOUND = { status: 'not-found' } as const
const NOT_ALLOWED = { status: 'refused', code: 'not-allowed' } as const
const TOO_MANY: DashboardInvalid = {
  status: 'refused',
  code: 'invalid',
  // i18n-ignore: the words of the hub, which the page puts in its own
  message: `one person can own ${DASHBOARDS_PER_OWNER} dashboards; delete one first`,
}

/** The hub's memory, shared by everybody who calls it. */
class FakeStore {
  private dashboards: ReadonlyMap<string, StoredDashboard> = new Map()
  private made = 0

  all(): readonly StoredDashboard[] {
    return [...this.dashboards.values()]
  }

  find(id: string): StoredDashboard | undefined {
    return this.dashboards.get(id)
  }

  put(dashboard: StoredDashboard): StoredDashboard {
    this.dashboards = new Map([...this.dashboards, [dashboard.id, dashboard]])
    return dashboard
  }

  remove(id: string): void {
    this.dashboards = new Map([...this.dashboards].filter(([other]) => other !== id))
  }

  nextId(): string {
    this.made += 1
    return `dash${this.made}`
  }
}

function accessOf(person: FakePerson, stored: StoredDashboard): DashboardAccess | null {
  if (person.admin || stored.ownerUserId === person.id) return 'owner'
  return stored.grants.find((grant) => grant.userId === person.id)?.level ?? null
}

function documentRefusal(
  content: DashboardContent,
  stored: DashboardContent | null,
): DashboardInvalid | null {
  const parsed = DashboardContentSchema.safeParse(content)
  const problems = parsed.success
    ? unreadableAutoWidgets(stored, parsed.data)
    : parsed.error.issues.map((issue) => issue.message)
  if (problems.length === 0) return null
  const message = problems.join('; ')
  return { status: 'refused', code: 'invalid', message }
}

/** A device the document opens further than before, and what is new about it. */
interface DeviceRise {
  readonly device: number
  readonly command: boolean
  readonly camera: boolean
  readonly chart: boolean
}

function risesOf(
  before: ReadonlyMap<number, DashboardDeviceUse>,
  next: DashboardContent,
): readonly DeviceRise[] {
  return [...devicesOfDashboard(next)].flatMap(([device, use]) => {
    const was = before.get(device)
    const rise: DeviceRise = {
      device,
      command: use.level === 'command' && was?.level !== 'command',
      camera: use.camera && !was?.camera,
      chart: use.chart && !was?.chart,
    }
    return !was || rise.command || rise.camera || rise.chart ? [rise] : []
  })
}

const allows = (own: DashboardDeviceUse | undefined, rise: DeviceRise): boolean =>
  own !== undefined &&
  (!rise.command || own.level === 'command') &&
  (!rise.camera || own.camera) &&
  (!rise.chart || own.chart)

/**
 * Judged on what the person reaches on their own. An owner needs only to see the device, since what
 * the dashboard opens never goes past the owner's reach; an editor needs the very right that is new.
 */
function rightsRefusal(
  person: FakePerson,
  access: DashboardAccess,
  stored: DashboardContent | null,
  next: DashboardContent,
): DashboardRefused | null {
  if (person.admin) return null
  const widgetIds = newAutoWidgets(stored, next)
  if (widgetIds.length > 0) return { status: 'refused', code: 'admin-only', widgetIds }
  const rises = risesOf(stored === null ? new Map() : devicesOfDashboard(stored), next)
  const hidden = rises.filter(({ device }) => !person.reach?.has(device))
  if (hidden.length > 0) {
    const deviceIds = hidden.map(({ device }) => device)
    return { status: 'refused', code: 'device-not-visible', deviceIds }
  }
  if (access === 'owner') return null
  const deviceIds = rises
    .filter((rise) => !allows(person.reach?.get(rise.device), rise))
    .map(({ device }) => device)
  return deviceIds.length > 0 ? { status: 'refused', code: 'device-not-allowed', deviceIds } : null
}

/** The widget with the devices the person sees; none when it had some and loses them all. */
function visibleWidget(person: FakePerson, widget: DashboardWidget): readonly DashboardWidget[] {
  const devices = widget.devices.filter((device) => person.reach?.has(device))
  if (devices.length === 0 && widget.devices.length > 0) return []
  const second = secondFieldOf(widget)
  if (second === undefined || person.reach?.has(second)) return [{ ...widget, devices }]
  const { second: _hidden, ...others } = widget
  return [{ ...others, devices }]
}

/** The chip with the devices the person sees; none when it had some and loses them all. */
function visibleChip(person: FakePerson, chip: DashboardChip): readonly DashboardChip[] {
  const devices = chip.devices.filter((device) => person.reach?.has(device))
  return devices.length === 0 && chip.devices.length > 0 ? [] : [{ ...chip, devices }]
}

/** Every layout without the positions of `gone`, those of breakpoints a newer version knows too. */
function layoutsWithout(
  layouts: DashboardPage['layouts'],
  gone: ReadonlySet<string>,
): DashboardPage['layouts'] {
  const kept = Object.entries(layouts).flatMap(([breakpoint, stored]) => {
    const layout = PageLayoutSchema.safeParse(stored)
    if (!layout.success) return []
    const sections = layout.data.sections.map((pos) => ({
      ...pos,
      widgets: pos.widgets.filter(({ id }) => !gone.has(id)),
    }))
    return [[breakpoint, { ...layout.data, sections }] as const]
  })
  return { ...layouts, ...Object.fromEntries(kept) }
}

function visiblePage(person: FakePerson, page: DashboardPage): DashboardPage {
  const sections = page.sections.map((section) => ({
    ...section,
    widgets: section.widgets.flatMap((widget) => visibleWidget(person, widget)),
  }))
  const left = new Set(sections.flatMap(({ widgets }) => widgets.map(({ id }) => id)))
  const before = page.sections.flatMap(({ widgets }) => widgets.map(({ id }) => id))
  const gone = new Set(before.filter((id) => !left.has(id)))
  const chips = page.chips?.flatMap((chip) => visibleChip(person, chip))
  return {
    ...page,
    sections,
    layouts: layoutsWithout(page.layouts, gone),
    ...(chips === undefined ? {} : { chips }),
  }
}

function visibleContent(person: FakePerson, content: DashboardContent): DashboardContent {
  if (person.admin) return content
  return { ...content, pages: content.pages.map((page) => visiblePage(person, page)) }
}

function summaryOf(stored: StoredDashboard, access: DashboardAccess): DashboardSummary {
  const { id, ownerUserId, revision, updatedAt, content } = stored
  const pages = content.pages.map((page) => ({
    id: page.id,
    title: page.title,
    ...(page.icon !== undefined && { icon: page.icon }),
  }))
  const icon = content.icon === undefined ? {} : { icon: content.icon }
  return { id, title: content.title, ...icon, ownerUserId, access, revision, updatedAt, pages }
}

/** A copy, as a call to the hub answers one: nobody holds an object of the store. */
function answered(
  { grants: _grants, ...stored }: StoredDashboard,
  access: DashboardAccess,
): Dashboard {
  return structuredClone({ ...stored, access })
}

function portFor(memory: FakeStore, seed: FakePortSeed): FakeDashboardsPort {
  const now = seed.now ?? Date.now
  const found = seed.people.find((person) => person.id === seed.caller)
  if (!found) throw new Error(`the fake hub has no person "${seed.caller}"`)
  const caller: FakePerson = found

  /** Undefined when the caller may not open it, as when it does not exist. */
  function open(id: string): readonly [StoredDashboard, DashboardAccess] | undefined {
    const stored = memory.find(id)
    const access = stored && accessOf(caller, stored)
    return stored && access ? [stored, access] : undefined
  }

  function owned(id: string): StoredDashboard {
    const opened = open(id)
    if (!opened) throw new Error(`there is no dashboard "${id}"`)
    const [stored, access] = opened
    if (access !== 'owner') throw new Error('only the owner or an admin may see or change sharing')
    return stored
  }

  function limitRefusal(): DashboardInvalid | null {
    const own = memory.all().filter((stored) => stored.ownerUserId === caller.id)
    return own.length < DASHBOARDS_PER_OWNER ? null : TOO_MANY
  }

  function personOf(id: string, ownerId: string | undefined): readonly DashboardPerson[] {
    const person = seed.people.find((one) => one.id === id)
    if (!person) return []
    const displayName = person.name ?? (caller.admin ? id : null)
    return [{ userId: id, displayName, isOwner: id === ownerId }]
  }

  /** Stored as the hub does: what it parsed, and no object of the caller. */
  function add(content: DashboardContent): Dashboard {
    const stored = memory.put({
      id: memory.nextId(),
      ownerUserId: caller.id,
      revision: 1,
      updatedAt: now(),
      updatedBy: caller.id,
      content: structuredClone(DashboardContentSchema.parse(content)),
      grants: [],
    })
    return answered(stored, 'owner')
  }

  return {
    as: (userId) => portFor(memory, { ...seed, caller: userId }),

    list: async () =>
      memory
        .all()
        .flatMap((stored) => {
          const access = accessOf(caller, stored)
          return access ? [summaryOf(stored, access)] : []
        })
        .toSorted((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)),

    get: async (id) => {
      const opened = open(id)
      return opened ? { status: 'ok', dashboard: answered(...opened) } : NOT_FOUND
    },

    create: async (content) => {
      const refusal =
        documentRefusal(content, null) ??
        limitRefusal() ??
        rightsRefusal(caller, 'owner', null, content)
      return refusal ?? { status: 'saved', dashboard: add(content) }
    },

    update: async ({ id, baseRevision, content }) => {
      const opened = open(id)
      if (!opened) return NOT_FOUND
      const [stored, access] = opened
      if (access === 'view') return NOT_ALLOWED
      if (baseRevision !== stored.revision) {
        return { status: 'conflict', current: answered(stored, access) }
      }
      const refusal =
        documentRefusal(content, stored.content) ??
        rightsRefusal(caller, access, stored.content, content)
      if (refusal) return refusal
      const saved = memory.put({
        ...stored,
        revision: stored.revision + 1,
        updatedAt: now(),
        updatedBy: caller.id,
        content: structuredClone(DashboardContentSchema.parse(content)),
      })
      return { status: 'saved', dashboard: answered(saved, access) }
    },

    duplicate: async ({ id, title }) => {
      const opened = open(id)
      if (!opened) return NOT_FOUND
      const copy = { ...visibleContent(caller, opened[0].content), title }
      return (
        documentRefusal(copy, copy) ?? limitRefusal() ?? { status: 'saved', dashboard: add(copy) }
      )
    },

    delete: async (id) => {
      const opened = open(id)
      if (!opened) return NOT_FOUND
      if (opened[1] !== 'owner') return NOT_ALLOWED
      memory.remove(id)
      return { status: 'deleted' }
    },

    share: async ({ id, userId, level }) => {
      const stored = owned(id)
      const grant: DashboardGrant = { userId, level, grantedBy: caller.id, grantedAt: now() }
      const others = stored.grants.filter((other) => other.userId !== userId)
      memory.put({ ...stored, grants: [...others, grant] })
      return grant
    },

    unshare: async ({ id, userId }) => {
      const stored = owned(id)
      const grants = stored.grants.filter((grant) => grant.userId !== userId)
      memory.put({ ...stored, grants })
      return { removed: grants.length < stored.grants.length }
    },

    listGrants: async (id) => structuredClone(owned(id).grants),

    judgeConditions: async (conditions) =>
      conditions.map(({ widgetId }) => ({
        widgetId,
        verdict: seed.judge?.(widgetId) ?? 'unknown',
      })),

    listPeople: async (id) => {
      const opened = open(id)
      if (!opened || opened[1] === 'view') return NOT_FOUND
      const [{ ownerUserId, grants }] = opened
      const ids = [ownerUserId, ...grants.map(({ userId }) => userId)]
      return { status: 'ok', people: ids.flatMap((one) => personOf(one, ownerUserId)) }
    },

    listEverybody: async () => {
      if (!caller.admin) throw new Error('only an admin may list the people')
      return seed.people.flatMap(({ id }) => personOf(id, undefined))
    },
  }
}

/** A hub with no dashboard yet; `create` makes the first. */
export function createFakePort(seed: FakePortSeed): FakeDashboardsPort {
  return portFor(new FakeStore(), seed)
}
