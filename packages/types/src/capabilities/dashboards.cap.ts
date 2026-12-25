import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { DASHBOARD_WIDGET_BOUNDS } from '../schemas/dashboard-widget-options.js'
import { DashboardContentSchema } from '../schemas/dashboard.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `dashboards` (planning#765) — pages of widgets a person arranges, keeps and shares.
 *
 * A dashboard has one owner. Sharing it is the `sharing` cap's (`kind: 'dashboard'`, with a
 * level); this cap only answers what the caller may do with it. A dashboard the caller may not
 * open is `not-found`, never "forbidden".
 *
 * A document that breaks the rules is ANSWERED (`refused`, `invalid`, a message), not thrown: page
 * and hub can be of different versions and the person must read why the save failed. So `content`
 * is not judged by the input schema; the provider parses it with `DashboardContentSchema`.
 */

/** The feature that opens the dashboards app and this cap. */
export const DASHBOARDS_FEATURE = 'dashboards'

/** What the caller may do with a dashboard. An administrator is `owner` on every one. */
export const DashboardAccessSchema = z.enum(['owner', 'edit', 'view'])
export type DashboardAccess = z.infer<typeof DashboardAccessSchema>

export const DashboardPageSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  icon: z.string().optional(),
})
export type DashboardPageSummary = z.infer<typeof DashboardPageSummarySchema>

export const DashboardSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  icon: z.string().optional(),
  ownerUserId: z.string(),
  access: DashboardAccessSchema,
  revision: z.number().int().positive(),
  updatedAt: z.number().int(),
  pages: z.array(DashboardPageSummarySchema),
})
export type DashboardSummary = z.infer<typeof DashboardSummarySchema>

export const DashboardSchema = z.object({
  id: z.string(),
  ownerUserId: z.string(),
  access: DashboardAccessSchema,
  /** Rises by one on every write; `update` sends the one it started from. */
  revision: z.number().int().positive(),
  updatedAt: z.number().int(),
  /** The user who wrote this revision. A removed device keeps the last person's. */
  updatedBy: z.string(),
  content: DashboardContentSchema,
})
export type Dashboard = z.infer<typeof DashboardSchema>

const DashboardIdInputSchema = z.object({ id: z.string().min(1).max(64) })

const NotFoundSchema = z.object({ status: z.literal('not-found') })
const SavedSchema = z.object({ status: z.literal('saved'), dashboard: DashboardSchema })
const NotAllowedSchema = z.object({
  status: z.literal('refused'),
  code: z.literal('not-allowed'),
})
const InvalidSchema = z.object({
  status: z.literal('refused'),
  code: z.literal('invalid'),
  /** What is wrong with the document, naming the page, section or widget. */
  message: z.string(),
})

/** Why a save was refused; nothing was written. One shape for `create` and `update`. */
export const DashboardRefusedSchema = z.discriminatedUnion('code', [
  NotAllowedSchema,
  InvalidSchema,
  z.object({
    status: z.literal('refused'),
    /** The caller cannot see these devices on their own. */
    code: z.literal('device-not-visible'),
    deviceIds: z.array(z.number().int()),
  }),
  z.object({
    status: z.literal('refused'),
    /** The caller sees these devices but does not hold the right the widget opens. */
    code: z.literal('device-not-allowed'),
    deviceIds: z.array(z.number().int()),
  }),
  z.object({
    status: z.literal('refused'),
    /** These widgets work out something new; only an administrator writes a rule or a value. */
    code: z.literal('admin-only'),
    widgetIds: z.array(z.string()),
  }),
])
export type DashboardRefused = z.infer<typeof DashboardRefusedSchema>

export const DashboardGetResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), dashboard: DashboardSchema }),
  NotFoundSchema,
])
export type DashboardGetResult = z.infer<typeof DashboardGetResultSchema>

export const DashboardCreateResultSchema = z.union([SavedSchema, DashboardRefusedSchema])
export type DashboardCreateResult = z.infer<typeof DashboardCreateResultSchema>

export const DashboardUpdateResultSchema = z.union([
  SavedSchema,
  /** `baseRevision` is not the stored one: nothing was written, `current` is what is stored. */
  z.object({ status: z.literal('conflict'), current: DashboardSchema }),
  NotFoundSchema,
  DashboardRefusedSchema,
])
export type DashboardUpdateResult = z.infer<typeof DashboardUpdateResultSchema>

export const DashboardDuplicateResultSchema = z.discriminatedUnion('status', [
  SavedSchema,
  NotFoundSchema,
  /** The new title. Devices the caller cannot see are left out, never refused. */
  InvalidSchema,
])
export type DashboardDuplicateResult = z.infer<typeof DashboardDuplicateResultSchema>

export const DashboardDeleteResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('deleted') }),
  NotFoundSchema,
  NotAllowedSchema,
])
export type DashboardDeleteResult = z.infer<typeof DashboardDeleteResultSchema>

export const DashboardUserCountSchema = z.object({
  total: z.number().int().nonnegative(),
  /** How many of them are shared with at least one other person. */
  shared: z.number().int().nonnegative(),
})
export type DashboardUserCount = z.infer<typeof DashboardUserCountSchema>

/** A person of a dashboard: what an editor needs to choose who sees a widget, and nothing else. */
export const DashboardPersonNameSchema = z.object({
  userId: z.string(),
  /** `null` = they gave no name. Only an administrator is told the username in its place. */
  displayName: z.string().nullable(),
  isOwner: z.boolean(),
})
export type DashboardPersonName = z.infer<typeof DashboardPersonNameSchema>

export const DashboardPeopleResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), people: z.array(DashboardPersonNameSchema) }),
  NotFoundSchema,
])
export type DashboardPeopleResult = z.infer<typeof DashboardPeopleResultSchema>

/** One visibility condition, asked for the widget it belongs to. */
export const DashboardConditionSchema = z.object({
  /** The widget, or any other name the page gave it: it only comes back with the answer. */
  widgetId: z.string().min(1).max(64),
  /** A condition of `visible.when`. One that cannot be read is answered `unknown`, not thrown. */
  when: z.unknown(),
})
export type DashboardCondition = z.infer<typeof DashboardConditionSchema>

export const DashboardVerdictSchema = z.object({
  widgetId: z.string(),
  /** `unknown` = a state is not known, or not to the caller: the page shows the widget. */
  verdict: z.enum(['shown', 'hidden', 'unknown']),
})
export type DashboardVerdict = z.infer<typeof DashboardVerdictSchema>

export const dashboardsCapability = {
  name: 'dashboards',
  scope: 'system',
  mode: 'singleton',
  role: { feature: DASHBOARDS_FEATURE },
  features: [
    {
      id: DASHBOARDS_FEATURE,
      app: 'dashboards',
      label: { key: 'feature.dashboards', fallback: 'Dashboards' },
      description: {
        key: 'feature.dashboards.description',
        fallback: 'Make dashboards, and open the ones other people share.',
      },
      defaultRoles: ['admin', 'viewer'],
    },
  ],
  methods: {
    /** The dashboards the caller may open, without their widgets: their own and those shared with them. */
    list: method(z.object({}), z.array(DashboardSummarySchema), {
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** One dashboard with its content. */
    get: method(DashboardIdInputSchema, DashboardGetResultSchema, {
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Store a new dashboard owned by the caller. `content` is a dashboard document. */
    create: method(z.object({ content: z.unknown() }), DashboardCreateResultSchema, {
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * Replace the content of a dashboard. `baseRevision` is the revision the edit started from;
     * when another one is stored nothing is written and the stored one is returned.
     */
    update: method(
      DashboardIdInputSchema.extend({
        baseRevision: z.number().int().nonnegative(),
        content: z.unknown(),
      }),
      DashboardUpdateResultSchema,
      { auth: 'protected', kind: 'mutation', access: 'create', caller: 'required' },
    ),
    /** Copy a dashboard; the caller owns the copy, without the devices they cannot see on their own. */
    duplicate: method(
      DashboardIdInputSchema.extend({ title: z.string() }),
      DashboardDuplicateResultSchema,
      { auth: 'protected', kind: 'mutation', access: 'create', caller: 'required' },
    ),
    /** Delete a dashboard and stop sharing it. Its owner or an administrator only. */
    delete: method(DashboardIdInputSchema, DashboardDeleteResultSchema, {
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
    /**
     * Judge visibility conditions now, on what the CALLER reaches on their own: a condition on a
     * device they cannot see is `unknown`, so the answer tells nobody a state they could not read.
     * It keeps nothing and names no dashboard: the editor asks it for a rule nobody saved yet.
     * One answer for each condition, in order.
     */
    judgeConditions: method(
      z.object({
        conditions: z.array(DashboardConditionSchema).max(DASHBOARD_WIDGET_BOUNDS.conditions),
      }),
      z.array(DashboardVerdictSchema),
      { auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /**
     * The people of one dashboard: its owner first, then who it is shared with. For whoever may
     * edit it; for anybody else, a person who may only view it included, it is `not-found`. An
     * account that is gone is left out.
     */
    listPeople: method(DashboardIdInputSchema, DashboardPeopleResultSchema, {
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** How many dashboards go with a user who is deleted, and how many of them are shared. */
    countForUser: method(z.object({ userId: z.string().min(1) }), DashboardUserCountSchema, {
      role: 'admin',
      auth: 'admin',
      kind: 'query',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition

export type IDashboardsProvider = InferProvider<typeof dashboardsCapability>
