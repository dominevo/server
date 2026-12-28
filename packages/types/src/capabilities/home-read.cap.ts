import { z } from 'zod'
import { CALENDARS_VIEW_FEATURE } from './calendars-read.cap.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { WeatherCreditSchema } from './weather-forecast-source.cap.js'

/** The most rows one answer carries; `more` counts the ones left out. */
export const HOME_READ_MAX_ROWS = 20
export const HOME_READ_MAX_DAYS = 14

/** What a person calls a kind of thing. Every device type belongs to one of these. */
export const HomeKindSchema = z.enum([
  'light',
  'switch',
  'door_or_window',
  'cover',
  'lock',
  'climate',
  'fan',
  'media',
  'appliance',
  'alarm',
  'sensor',
  'camera',
  'other',
])
export type HomeKind = z.infer<typeof HomeKindSchema>

/** The one state a person reads on a thing. `unknown`: it reports none; never read as off. */
export const HomeStateSchema = z.enum([
  'on',
  'off',
  'open',
  'opening',
  'closing',
  'closed',
  'part_open',
  'locked',
  'unlocked',
  'locking',
  'unlocking',
  'jammed',
  'playing',
  'paused',
  'idle',
  'running',
  'docked',
  'error',
  'detected',
  'clear',
  'armed',
  'disarmed',
  'triggered',
  'offline',
  'unknown',
])
export type HomeState = z.infer<typeof HomeStateSchema>

/** The names of figures and columns. An app says them in the person's language. */
export const HomeLabelSchema = z.enum([
  'condition',
  'temperature',
  'humidity',
  'wind',
  'pressure',
  'temperature_min',
  'temperature_max',
  /** Rain and melted snow. */
  'rain_chance',
  'rain',
  'house_today',
  'house_now',
  'solar_today',
  'solar_now',
  'grid_import_today',
  'grid_export_today',
  'battery_charge',
  'device',
  'room',
  'item',
  'level',
  'time',
  'camera',
  'what',
  'day',
  'title',
])
export type HomeLabel = z.infer<typeof HomeLabelSchema>

export const HomeReadingSchema = z.object({ value: z.number(), unit: z.string() })
export type HomeReading = z.infer<typeof HomeReadingSchema>

export const HomeDeviceRowSchema = z.object({
  deviceId: z.number().int(),
  name: z.string(),
  room: z.string().nullable(),
  kind: HomeKindSchema,
  /** `null`: it has a figure (a thermometer) and no state. */
  state: HomeStateSchema.nullable(),
  /** A figure beside the state: brightness, opening, temperature. */
  reading: HomeReadingSchema.nullable(),
  /** This person may switch it on and off as it stands here. Absent: they may not, or it is no such thing. */
  control: z.literal('power').optional(),
})
export type HomeDeviceRow = z.infer<typeof HomeDeviceRowSchema>

/** The most cameras one answer shows; `more` counts the ones left out. */
export const HOME_READ_MAX_PICTURES = 4

/**
 * The picture of one camera, never the picture itself: an app loads it with its own request
 * (`snapshot.getSnapshotLinks`), so whoever looks at it is checked again then.
 */
export const HomePictureSchema = z.object({
  deviceId: z.number().int(),
  name: z.string(),
  room: z.string().nullable(),
  /** `now`: of this moment. `kept`: the last one there is. `none`: nothing to show. */
  picture: z.enum(['now', 'kept', 'none']),
  /** When it was taken, as a person reads it where the hub is: `09:10`, or `2026-12-26 09:10`. */
  takenAt: z.string().nullable(),
  /** Why it is not of now; `null` = it is, or nothing says why. */
  why: z.enum(['switched_off', 'asleep', 'offline', 'no_picture']).nullable(),
})
export type HomePicture = z.infer<typeof HomePictureSchema>

/** `null`: not reported. Never a zero. */
const HomeCellSchema = z.union([z.string(), z.number()]).nullable()
export type HomeCell = z.infer<typeof HomeCellSchema>

/**
 * How an answer is shown: a closed set. The figures an app draws come from here, never from what a
 * model wrote about them.
 */
export const HomeBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('devices'), rows: z.array(HomeDeviceRowSchema) }),
  z.object({
    type: z.literal('values'),
    values: z.array(
      z.object({ label: HomeLabelSchema, value: HomeCellSchema, unit: z.string().nullable() }),
    ),
  }),
  z.object({
    type: z.literal('table'),
    columns: z.array(z.object({ label: HomeLabelSchema, unit: z.string().nullable() })),
    rows: z.array(z.array(HomeCellSchema)),
  }),
  z.object({ type: z.literal('pictures'), cameras: z.array(HomePictureSchema) }),
])
export type HomeBlock = z.infer<typeof HomeBlockSchema>

/**
 * Why something of the home is not in an answer, or is not fresh: `offline`, `no_answer` (it was
 * asked and did not say), `not_reported` (it answered without this figure), `old` (the figure shown
 * is the one it last gave).
 */
export const HomeUnreadReasonSchema = z.enum(['offline', 'no_answer', 'not_reported', 'old'])
export type HomeUnreadReason = z.infer<typeof HomeUnreadReasonSchema>

export const HomeUnreadItemSchema = z.object({
  /** `null`: the home has no name for it (an account that did not even list its calendars). */
  name: z.string().nullable(),
  reason: HomeUnreadReasonSchema,
  /** Since when, as a person reads it where the hub is: `09:10`, or `2026-12-26 09:10`. */
  since: z.string().nullable(),
})
export type HomeUnreadItem = z.infer<typeof HomeUnreadItemSchema>

/** The most names `unread` gives; its `count` is of all of them. */
export const HOME_READ_MAX_UNREAD = 12

export const HomeUnreadSchema = z.object({
  count: z.number().int().positive(),
  items: z.array(HomeUnreadItemSchema),
})
export type HomeUnread = z.infer<typeof HomeUnreadSchema>

export const HomeAnswerSchema = z.object({
  /** What was looked at: a name the home knows (a room, a camera, an installation) and how many. */
  about: z.object({
    place: z.string().nullable(),
    count: z.number().int().nonnegative().nullable(),
    /** The count is a lower bound: more was there than one read answers. */
    atLeast: z.boolean(),
  }),
  /** `null` = nothing to show; `hint` says why. */
  block: HomeBlockSchema.nullable(),
  /** Rows left out. */
  more: z.number().int().nonnegative(),
  /** What to try next, for whoever asked: an unknown name with the known ones, a part not read. */
  hint: z.string().nullable(),
  /** What could not be read, counted and named; `null` = everything asked for was read. */
  unread: HomeUnreadSchema.nullable(),
  /** Whose data it is: an app shows it beside the block. `null` = nobody to name. */
  credit: WeatherCreditSchema.pick({ shortText: true, url: true }).nullable(),
})
export type HomeAnswer = z.infer<typeof HomeAnswerSchema>

const HomeNameSchema = z.string().trim().min(1).max(80)

export const HomeDevicesInputSchema = z.object({
  name: HomeNameSchema.optional().describe('Part of the name of a device'),
  room: HomeNameSchema.optional().describe('Name of a room or area'),
  kind: HomeKindSchema.optional().describe(
    'Kind of device. Give it whenever one is asked about: door_or_window for what is open, light for lights',
  ),
})
export type HomeDevicesInput = z.infer<typeof HomeDevicesInputSchema>

export const HomeActiveInputSchema = HomeDevicesInputSchema.pick({ room: true, kind: true })
export type HomeActiveInput = z.infer<typeof HomeActiveInputSchema>

export const HomeEventsInputSchema = z.object({
  camera: HomeNameSchema.optional().describe(
    'Name of a camera, or of the room or place it looks at, like the garden. Give it whenever a place is said, leave it out for all the cameras',
  ),
  what: z
    .enum(['person', 'vehicle', 'animal', 'package'])
    .optional()
    .describe('What the camera saw. Give it whenever the question names one, like animals'),
})
export type HomeEventsInput = z.infer<typeof HomeEventsInputSchema>

export const HomeCameraInputSchema = z.object({
  camera: HomeNameSchema.optional().describe(
    'Name of a camera, or of the room or place it looks at, like the garden. Leave it out for all the cameras',
  ),
})
export type HomeCameraInput = z.infer<typeof HomeCameraInputSchema>

export const HomeWeatherInputSchema = z.object({
  day: z
    .enum(['today', 'tomorrow'])
    .optional()
    .describe('today (with the weather now) or tomorrow'),
  place: HomeNameSchema.optional().describe(
    'Name of a town or a saved place outdoors, never a room; leave it out for the home',
  ),
})
export type HomeWeatherInput = z.infer<typeof HomeWeatherInputSchema>

export const HomeCalendarInputSchema = z.object({
  days: z
    .number()
    .int()
    .min(1)
    .max(HOME_READ_MAX_DAYS)
    .optional()
    .describe('How many days from today; 1 is today only'),
})
export type HomeCalendarInput = z.infer<typeof HomeCalendarInputSchema>

/**
 * `home-read` (planning#1665) — the short questions about a home: eight reads with plain names, few
 * flat arguments and short answers, for an assistant. They are light tools of the MCP
 * catalog and the functions the Chat app offers a model: one declaration for both.
 *
 * The hub answers each by asking its own methods AS THE CALLER, so an answer holds what that person
 * may see and nothing else. Things are named, never numbered: a name nobody knows is answered with
 * the names that exist. Nothing here changes anything.
 */
export const homeReadCapability = {
  name: 'home-read',
  scope: 'system',
  mode: 'singleton',
  mount: { kind: 'server-provided' },
  methods: {
    /** Find devices by name, room or kind and read the state of each one, like how warm a room is. */
    devices: method(HomeDevicesInputSchema, HomeAnswerSchema, {
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_devices', effect: 'read', toolset: 'ops', data: 'home' },
    }),
    /** List only what is on, open, unlocked, playing or running right now. For one kind of thing give its kind. */
    active: method(HomeActiveInputSchema, HomeAnswerSchema, {
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_active', effect: 'read', toolset: 'ops', data: 'home' },
    }),
    /** List low batteries and the parts or supplies to replace, refill or empty. */
    batteries: method(z.object({}), HomeAnswerSchema, {
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_batteries', effect: 'read', toolset: 'ops', data: 'home' },
    }),
    /** List what the cameras saw today: people, vehicles, animals, packages, everywhere or in one place. */
    events: method(HomeEventsInputSchema, HomeAnswerSchema, {
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_events', effect: 'read', toolset: 'ops', data: 'home' },
    }),
    /** Show the person the picture of a camera, or of all of them, as it is now: also when they ask how a place looks now or say let me see it. You get when it was taken, not what is in it. */
    camera: method(HomeCameraInputSchema, HomeAnswerSchema, {
      auth: 'protected',
      role: 'baseline',
      mcp: {
        tool: 'home_camera',
        effect: 'read',
        toolset: 'ops',
        data: 'home',
        // Only the Chat app has a card to show the picture on.
        appOnly: true,
      },
    }),
    /** Read the weather outdoors, now and the forecast of today or tomorrow. Never of a room of the house. */
    weather: method(HomeWeatherInputSchema, HomeAnswerSchema, {
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_weather', effect: 'read', toolset: 'ops', data: 'home' },
    }),
    /** List the calendar events of today or of the next days. */
    calendar: method(HomeCalendarInputSchema, HomeAnswerSchema, {
      auth: 'protected',
      role: { feature: CALENDARS_VIEW_FEATURE },
      mcp: { tool: 'home_calendar', effect: 'read', toolset: 'ops', data: 'personal' },
    }),
    /** Read the energy used, produced and exchanged with the grid today. */
    energy: method(z.object({}), HomeAnswerSchema, {
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_energy', effect: 'read', toolset: 'ops', data: 'home' },
    }),
  },
  vocabulary: {
    notOperatorFacing:
      'questions about the whole home, each answered from the capabilities that own it',
  },
} as const satisfies CapabilityDefinition

export type IHomeReadProvider = InferProvider<typeof homeReadCapability>
