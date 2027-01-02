/**
 * What the widgets of a phone read about the house and the system (planning#1667): what is low or
 * offline, the system at a glance, the nodes, the recordings. Served by `device-tiles`.
 *
 * One rule runs through every shape: a figure that could not be read is `null` (or its part is
 * `unread` / `unknown`), never `0`, and it never fails the rest of the answer.
 */
import { z } from 'zod'
import { NonNegativeInt } from '../schema-parts.js'

const DeviceIdSchema = NonNegativeInt

/** The most rows one family or list answers, and how many it answers when not told. */
export const SYSTEM_WIDGET_ROWS_MAX = 100
/** The longest a name is on the wire: longer ones are cut with an ellipsis. */
export const SYSTEM_WIDGET_TEXT_MAX = 80
/** How many names a part of the summary carries. */
export const SYSTEM_SUMMARY_WORST_MAX = 3

const TextSchema = z.string().max(SYSTEM_WIDGET_TEXT_MAX)
const EpochMsSchema = z.number()

/** When the answer was put together, and until when a widget may show it as current. */
const freshness = { checkedAt: EpochMsSchema, freshUntil: EpochMsSchema }

const UnreadSchema = z.object({ state: z.literal('unread') })

export const DEVICE_ATTENTION_FAMILIES = ['batteries', 'consumables', 'offline'] as const
export const DeviceAttentionFamilyIdSchema = z.enum(DEVICE_ATTENTION_FAMILIES)
export type DeviceAttentionFamilyId = z.infer<typeof DeviceAttentionFamilyIdSchema>

export const DeviceAttentionLevelSchema = z.object({ value: z.number(), unit: z.string() })
export type DeviceAttentionLevel = z.infer<typeof DeviceAttentionLevelSchema>

/**
 * What is wrong, as a code the widget has the words of each language for. One closed list for every
 * read: a battery is `low`; a consumable `low`, `empty`, `full` or `replace`; a device or a node
 * `offline`; an update `waiting` or `failed`; the space of a disk `low` or `critical`.
 */
export const SystemWidgetWordSchema = z.enum([
  'low',
  'critical',
  'empty',
  'full',
  'replace',
  'offline',
  'waiting',
  'failed',
])
export type SystemWidgetWord = z.infer<typeof SystemWidgetWordSchema>

/** Judged by the hub, never by the widget. `fine` = nothing wrong among what was read. */
export const SystemWidgetStateSchema = z.enum(['fine', 'attention', 'unknown'])
export type SystemWidgetState = z.infer<typeof SystemWidgetStateSchema>

/** The consumable a row is about. */
const ConsumableRefSchema = z.object({
  key: z.string(),
  name: TextSchema,
  /**
   * Whether `consumables.reset` means something for it, as the device says. Told to an
   * administrator alone, who alone may call it; absent = not told, which is never a yes.
   */
  resettable: z.boolean().optional(),
})

export const DeviceAttentionRowSchema = z.object({
  deviceId: DeviceIdSchema,
  name: TextSchema,
  /** The room, else the device it belongs to; `null` = none the caller may see. */
  place: TextSchema.nullable(),
  /** The consumable the row is about: a device has one row per consumable. */
  item: ConsumableRefSchema.nullable(),
  /** `null` = the source gives a verdict and no number. */
  level: DeviceAttentionLevelSchema.nullable(),
  word: SystemWidgetWordSchema,
  /** Since when, as far as the hub saw it; `null` = not known. */
  since: EpochMsSchema.nullable(),
})
export type DeviceAttentionRow = z.infer<typeof DeviceAttentionRowSchema>

export const DeviceAttentionFamilySchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('read'),
    /** The percentage the family was judged at; `null` where no number is compared. */
    threshold: z.number().nullable(),
    /** All of them, whatever the bound on `rows`. */
    total: NonNegativeInt,
    /** How many of the caller's devices (or consumables) told nothing: apart from `total`. */
    unread: NonNegativeInt,
    /** Worst first. */
    rows: z.array(DeviceAttentionRowSchema).max(SYSTEM_WIDGET_ROWS_MAX),
  }),
  UnreadSchema,
])
export type DeviceAttentionFamily = z.infer<typeof DeviceAttentionFamilySchema>

/** `null` = the family was not asked for. */
export const DeviceAttentionSchema = z.object({
  ...freshness,
  families: z.object({
    batteries: DeviceAttentionFamilySchema.nullable(),
    consumables: DeviceAttentionFamilySchema.nullable(),
    offline: DeviceAttentionFamilySchema.nullable(),
  }),
})
export type DeviceAttention = z.infer<typeof DeviceAttentionSchema>

/** The system reads are of an administrator; another person is told so, and nothing else. */
const RefusedSchema = z.object({ status: z.literal('refused'), reason: z.literal('not-admin') })

export const SystemSummaryWorstSchema = z.object({
  /** The device, the node, the package or the storage class. */
  name: TextSchema,
  /** As in `getDeviceAttention`: the consumable of the device. */
  item: ConsumableRefSchema.nullable(),
  /** An update alone: the version that waits, or that failed. */
  version: TextSchema.nullable(),
  level: DeviceAttentionLevelSchema.nullable(),
  word: SystemWidgetWordSchema,
  since: EpochMsSchema.nullable(),
})
export type SystemSummaryWorst = z.infer<typeof SystemSummaryWorstSchema>

const summaryPart = {
  state: SystemWidgetStateSchema,
  count: NonNegativeInt.nullable(),
  unread: NonNegativeInt.nullable(),
  worst: z.array(SystemSummaryWorstSchema).max(SYSTEM_SUMMARY_WORST_MAX),
}
export const SystemSummaryPartSchema = z.object(summaryPart)
export type SystemSummaryPart = z.infer<typeof SystemSummaryPartSchema>

export const SystemSummaryStorageSchema = z.object({
  ...summaryPart,
  /** The storage class `usedPercent` and `freeBytes` are of: the fullest one. */
  class: z.string().nullable(),
  usedPercent: z.number().nullable(),
  freeBytes: z.number().nullable(),
})
export type SystemSummaryStorage = z.infer<typeof SystemSummaryStorageSchema>

export const SystemSummarySchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    ...freshness,
    batteries: SystemSummaryPartSchema,
    consumables: SystemSummaryPartSchema,
    offline: SystemSummaryPartSchema,
    nodesDown: SystemSummaryPartSchema,
    updates: SystemSummaryPartSchema,
    storage: SystemSummaryStorageSchema,
  }),
  RefusedSchema,
])
export type SystemSummary = z.infer<typeof SystemSummarySchema>

export const ClusterSummaryNodeSchema = z.object({
  nodeId: z.string(),
  name: TextSchema,
  isHub: z.boolean(),
  online: z.boolean(),
  /** `null` = on, or not known since when. */
  downSince: EpochMsSchema.nullable(),
  /** The mean of the last minutes. */
  cpuPercent: z.number().nullable(),
  cpuState: SystemWidgetStateSchema,
  memoryPercent: z.number().nullable(),
  memoryState: SystemWidgetStateSchema,
})
export type ClusterSummaryNode = z.infer<typeof ClusterSummaryNodeSchema>

export const ClusterSummarySchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    ...freshness,
    nodes: z.discriminatedUnion('state', [
      z.object({
        state: z.literal('read'),
        total: NonNegativeInt,
        online: NonNegativeInt,
        /** `false` = a node that is down may be missing from the list. */
        complete: z.boolean(),
        /** The ones that are down first, then the hub, then by name. */
        rows: z.array(ClusterSummaryNodeSchema).max(SYSTEM_WIDGET_ROWS_MAX),
      }),
      UnreadSchema,
    ]),
    analysis: z.object({
      framesPerSecond: z.number().nullable(),
      /** Cameras the analysis works on NOW: one that waits for motion is not among them. */
      camerasAnalysed: NonNegativeInt.nullable(),
      camerasTotal: NonNegativeInt.nullable(),
      /** Nodes that run the analysis and did not tell: the two numbers are without them. */
      unread: NonNegativeInt,
    }),
    /** The hottest processor of the cluster, in °C. */
    hottest: z.object({ celsius: z.number(), nodeName: TextSchema }).nullable(),
  }),
  RefusedSchema,
])
export type ClusterSummary = z.infer<typeof ClusterSummarySchema>

export const RecordingSummaryCameraStateSchema = z.enum([
  /** It should be writing and is not. */
  'stopped',
  /** Not known yet whether it writes. */
  'unread',
  'recording',
  /** Nothing to write now: outside its hours, or no event to record. */
  'waiting',
])
export type RecordingSummaryCameraState = z.infer<typeof RecordingSummaryCameraStateSchema>

export const RecordingSummaryCameraSchema = z.object({
  deviceId: DeviceIdSchema,
  name: TextSchema,
  state: RecordingSummaryCameraStateSchema,
  stoppedSince: EpochMsSchema.nullable(),
  /** Days between the oldest footage held and now; `null` = not known. */
  daysKept: z.number().nullable(),
})
export type RecordingSummaryCamera = z.infer<typeof RecordingSummaryCameraSchema>

export const RecordingSummaryClassSchema = z.object({
  /** The storage class: `recordings`, `recordingsLow`, `eventMedia`. */
  class: z.string(),
  name: TextSchema,
  /** `attention` = nearly full, by the band the storage notifications hold. */
  state: SystemWidgetStateSchema,
  /** Of the disks the class is on, each counted once: `usedBytes` + `freeBytes` = `totalBytes`. */
  usedPercent: z.number().nullable(),
  usedBytes: z.number().nullable(),
  freeBytes: z.number().nullable(),
  totalBytes: z.number().nullable(),
  /** What of it the system itself holds for this class; `null` = not measured. */
  heldBytes: z.number().nullable(),
  /** Locations of the class whose disk could not be read. */
  unread: NonNegativeInt,
})
export type RecordingSummaryClass = z.infer<typeof RecordingSummaryClassSchema>

export const RecordingSummarySchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    ...freshness,
    cameras: z.discriminatedUnion('state', [
      z.object({
        state: z.literal('read'),
        /** Cameras whose recording is switched on: the sum of the four counts after it. */
        total: NonNegativeInt,
        recording: NonNegativeInt,
        stopped: NonNegativeInt,
        waiting: NonNegativeInt,
        unread: NonNegativeInt,
        /** The stopped ones first, longest first; then the unread ones, then by name. */
        rows: z.array(RecordingSummaryCameraSchema).max(SYSTEM_WIDGET_ROWS_MAX),
      }),
      UnreadSchema,
    ]),
    storage: z.discriminatedUnion('state', [
      z.object({
        state: z.literal('read'),
        classes: z.array(RecordingSummaryClassSchema).max(8),
        /** The class `usedPercent` and `freeBytes` are of: the fullest one. */
        class: z.string().nullable(),
        usedPercent: z.number().nullable(),
        freeBytes: z.number().nullable(),
        /** Days of footage the space holds at the rate of the last day. */
        estimatedDays: z.number().nullable(),
      }),
      UnreadSchema,
    ]),
  }),
  RefusedSchema,
])
export type RecordingSummary = z.infer<typeof RecordingSummarySchema>
