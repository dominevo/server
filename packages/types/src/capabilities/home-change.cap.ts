import { z } from 'zod'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { HomeKindSchema, HomeReadingSchema, HomeStateSchema } from './home-read.cap.js'

/** The most devices one change holds: more than a person reads on a card is no question. */
export const HOME_CHANGE_MAX_TARGETS = 10
/** How long a person has to answer. */
export const HOME_CHANGE_TTL_MS = 2 * 60_000

export const HomeChangeActionSchema = z.enum([
  'turn_on',
  'turn_off',
  'open',
  'close',
  'set_position',
  'set_temperature',
  'run',
])
export type HomeChangeAction = z.infer<typeof HomeChangeActionSchema>

/** One thing that would change, as it is now. */
export const HomeChangeTargetSchema = z.object({
  /** `null`: an Action is no device. */
  deviceId: z.number().int().nullable(),
  /** With its room when another target has the same name. */
  name: z.string(),
  room: z.string().nullable(),
  kind: HomeKindSchema.nullable(),
  state: HomeStateSchema.nullable(),
  /** What it reads now: how far open, the temperature it is set to. */
  reading: HomeReadingSchema.nullable(),
})
export type HomeChangeTarget = z.infer<typeof HomeChangeTargetSchema>

/** What the steps of an Action do, in the language of the person. */
export const HomeChangeDoesSchema = z.object({
  /** The first few, each a command with its device: "Close Kitchen shutter". */
  steps: z.array(z.string()),
  /** So many more, those on something this person does not see among them. */
  more: z.number().int().min(0),
})
export type HomeChangeDoes = z.infer<typeof HomeChangeDoesSchema>

/** What a card shows. All of it is the hub's: no word of it was written by a model. */
export const HomeChangeSchema = z.object({
  action: HomeChangeActionSchema,
  /** The opening or the temperature asked for; `null` for the rest. */
  value: HomeReadingSchema.nullable(),
  targets: z.array(HomeChangeTargetSchema).min(1).max(HOME_CHANGE_MAX_TARGETS),
  /** What it runs is kept somewhere the hub cannot read: the card says so. */
  unseen: z.boolean(),
  /** What an Action does, when the hub can read its steps and they do something. */
  does: HomeChangeDoesSchema.nullable(),
})
export type HomeChange = z.infer<typeof HomeChangeSchema>

/** Why nothing is proposed. */
export const HomeNoChangeReasonSchema = z.enum([
  /** Nothing has that name; `hint` gives the nearest. */
  'not_found',
  /** It is not clear which one: the person is asked. */
  'which_one',
  /** It is so already. */
  'already',
  /** A lock, an alarm, a siren, a way in: only by hand, where the app protects it. */
  'by_hand',
  /** This person may not. */
  'not_allowed',
  'offline',
  'out_of_range',
  /** It cannot do this, or not in the mode it is in. */
  'cannot',
  'too_many',
])
export type HomeNoChangeReason = z.infer<typeof HomeNoChangeReasonSchema>

export const HomeProposalSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('proposed'),
    /** One use, for this person and this very change. An app's, never a model's. */
    token: z.string(),
    expiresInMs: z.number().int().positive(),
    change: HomeChangeSchema,
    /** What was left out, for whoever asked. */
    hint: z.string().nullable(),
  }),
  z.object({
    status: z.literal('not_proposed'),
    reason: HomeNoChangeReasonSchema,
    /** The name of the one thing it is about, when it is one. */
    about: z.string().nullable(),
    hint: z.string(),
  }),
])
export type HomeProposal = z.infer<typeof HomeProposalSchema>

/** How a change ended. `gone`: no change of this person waits under that token. */
export const HomeChangeEndSchema = z.enum([
  'done',
  'partly',
  'failed',
  'refused',
  'declined',
  'gone',
])
export type HomeChangeEnd = z.infer<typeof HomeChangeEndSchema>

export const HomeChangeFailureSchema = z.object({
  name: z.string(),
  /** `changed`: it is not what the card showed any more. */
  reason: z.enum(['refused', 'no_answer', 'failed', 'changed']),
})
export type HomeChangeFailure = z.infer<typeof HomeChangeFailureSchema>

export const HomeChangeResultSchema = z.object({
  end: HomeChangeEndSchema,
  /** When it ended; `null` for `gone`. */
  atMs: z.number().int().nullable(),
  /** What did not change, by name. */
  failed: z.array(HomeChangeFailureSchema),
})
export type HomeChangeResult = z.infer<typeof HomeChangeResultSchema>

/** What became of a change that was proposed to a person, for the next thing they ask. */
export const HomeChangeSaidSchema = z.object({
  action: HomeChangeActionSchema,
  value: HomeReadingSchema.nullable(),
  names: z.array(z.string()),
  became: z.enum([
    ...HomeChangeEndSchema.exclude(['gone']).options,
    /** The card still waits. */
    'waiting',
    /** Nobody answered in time: nothing changed. */
    'expired',
  ]),
  failed: z.array(z.string()),
})
export type HomeChangeSaid = z.infer<typeof HomeChangeSaidSchema>

const NameSchema = z.string().trim().min(1).max(80)
const RoomSchema = NameSchema.optional().describe('Name of a room or area')

export const HomeSwitchInputSchema = z.object({
  on: z.boolean().describe('true to turn on, false to turn off'),
  name: NameSchema.optional().describe(
    'Name of the light or switch; the word for lights means all of them. Leave it out for the lights of a room',
  ),
  room: RoomSchema,
})
export type HomeSwitchInput = z.infer<typeof HomeSwitchInputSchema>

export const HomeCoverInputSchema = z.object({
  position: z.number().int().min(0).max(100).describe('0 is closed, 100 is fully open'),
  name: NameSchema.optional().describe('Name of the shutter, blind, curtain or awning'),
  room: RoomSchema,
})
export type HomeCoverInput = z.infer<typeof HomeCoverInputSchema>

export const HomeTemperatureInputSchema = z.object({
  degrees: z.number().min(5).max(35).describe('Temperature to reach, in degrees Celsius'),
  name: NameSchema.optional().describe('Name of the thermostat'),
  room: RoomSchema,
})
export type HomeTemperatureInput = z.infer<typeof HomeTemperatureInputSchema>

export const HomeRunInputSchema = z.object({
  name: NameSchema.describe('Name of the scene, script, action or automation'),
})
export type HomeRunInput = z.infer<typeof HomeRunInputSchema>

export const HomeChangeAnswerInputSchema = z
  .object({ token: z.string().min(1).max(100), confirm: z.boolean() })
  .strict()
export type HomeChangeAnswerInput = z.infer<typeof HomeChangeAnswerInputSchema>

/**
 * `home-change` (planning#1665, D1294) — an assistant PROPOSES a change of the home and a person makes it.
 *
 * Four proposing methods find what is meant, read how it is now and answer what a card shows with a
 * token. They change nothing: their effect in the MCP catalog is `propose`, and only the person's own
 * assistant is offered them. `answer` is the person's word on one card, from their own session: what
 * runs is exactly what the card showed, once, through the same methods and gates as their own tap.
 *
 * What an app protects itself stays there: locks, alarms, sirens, doors, gates and garage doors are
 * never proposed. A script or an automation whose steps the hub cannot read is, with a notice (`unseen`).
 */
export const homeChangeCapability = {
  name: 'home-change',
  scope: 'system',
  mode: 'singleton',
  mount: { kind: 'server-provided' },
  methods: {
    /** Propose to turn lights or plain switches on or off. The person confirms it in the app. */
    power: method(HomeSwitchInputSchema, HomeProposalSchema, {
      kind: 'mutation',
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_switch', effect: 'propose', toolset: 'ops', data: 'home' },
    }),
    /** Propose to open, close or move shutters, blinds, curtains or awnings. The person confirms it in the app. */
    cover: method(HomeCoverInputSchema, HomeProposalSchema, {
      kind: 'mutation',
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_cover', effect: 'propose', toolset: 'ops', data: 'home' },
    }),
    /** Propose the temperature a thermostat of the house should reach. The person confirms it in the app. */
    temperature: method(HomeTemperatureInputSchema, HomeProposalSchema, {
      kind: 'mutation',
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_temperature', effect: 'propose', toolset: 'ops', data: 'home' },
    }),
    /** Propose to run a scene, script, action or automation by its name. The person confirms it in the app. */
    run: method(HomeRunInputSchema, HomeProposalSchema, {
      kind: 'mutation',
      auth: 'protected',
      role: 'baseline',
      mcp: { tool: 'home_run', effect: 'propose', toolset: 'ops', data: 'home' },
    }),
    /** The person's yes or no to one proposed change, from their own session. */
    answer: method(HomeChangeAnswerInputSchema, HomeChangeResultSchema, {
      kind: 'mutation',
      auth: 'protected',
      role: 'baseline',
    }),
  },
  vocabulary: {
    notOperatorFacing:
      'changes an assistant proposes and a person confirms, each made by the capability that owns it',
  },
} as const satisfies CapabilityDefinition

export type IHomeChangeProvider = InferProvider<typeof homeChangeCapability>
