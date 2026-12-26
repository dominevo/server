/**
 * A stored device report as the `config` of a rule, and back (planning#1504). The form is flat, so
 * the targets and the template are spread over plain keys; every other key passes as it is, one
 * this version does not know included.
 */
import type { SaveSourceRuleInput } from '@dominevo/types'
import { z } from 'zod'
import {
  type NcDeviceReportRule,
  type NcDeviceReportRuleInput,
  NcDeviceReportRuleInputSchema,
} from '../device-report/device-report-rule.js'

type Config = Readonly<Record<string, unknown>>

/** What a rule has beside its settings: never read from a `config`. */
const NOT_SETTINGS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'enabled',
  'delivery',
  'ownerUserId',
  'generatedAt',
  'createdBy',
  'createdAt',
  'updatedAt',
])
/** Stored under these names, shown under the form's own. */
const STORED_SHAPE: ReadonlySet<string> = new Set(['deviceId', 'targets', 'template'])
const FORM_SHAPE: ReadonlySet<string> = new Set([
  'deviceId',
  'targetIds',
  'targetParams',
  'templateTitle',
  'templateBody',
])

function without(record: Config, ...left: readonly ReadonlySet<string>[]): Config {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => !left.some((names) => names.has(key))),
  )
}

export function deviceReportConfigOf(rule: NcDeviceReportRule): Record<string, unknown> {
  const params = rule.targets.flatMap((target) =>
    target.params === undefined ? [] : [[target.targetId, target.params] as const],
  )
  return {
    ...without(rule, NOT_SETTINGS, STORED_SHAPE),
    // The device field of a form holds its id as text.
    deviceId: String(rule.deviceId),
    targetIds: rule.targets.map((target) => target.targetId),
    ...(params.length > 0 ? { targetParams: Object.fromEntries(params) } : {}),
    ...(rule.template?.title !== undefined ? { templateTitle: rule.template.title } : {}),
    ...(rule.template?.body !== undefined ? { templateBody: rule.template.body } : {}),
  }
}

const DeviceIdSchema = z.union([
  z.number(),
  z
    .string()
    .regex(/^\d+$/)
    .transform((text) => Number(text)),
])
const TargetIdsSchema = z.array(z.string().min(1))
const ByTargetSchema = z.record(z.string(), z.unknown())

/** What is kept per target, for the targets the rule still has. */
function forTargets(value: unknown, targetIds: readonly string[]): Config | undefined {
  const parsed = ByTargetSchema.safeParse(value)
  if (!parsed.success) return undefined
  const kept = Object.entries(parsed.data).filter(([targetId]) => targetIds.includes(targetId))
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/** An empty text is no text of one's own: the hub's wording is used. */
function ownText(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value
}

/** The settings to store for `config`; not judged yet. */
function settingsOf(config: Config): Record<string, unknown> {
  const device = DeviceIdSchema.safeParse(config['deviceId'])
  const ids = TargetIdsSchema.safeParse(config['targetIds'])
  const targetIds = ids.success ? [...new Set(ids.data)] : []
  const params = forTargets(config['targetParams'], targetIds) ?? {}
  const overrides = forTargets(config['targetOverrides'], targetIds)
  const title = ownText(config['templateTitle'])
  const body = ownText(config['templateBody'])
  const { targetOverrides: _pruned, ...rest } = without(
    config,
    NOT_SETTINGS,
    STORED_SHAPE,
    FORM_SHAPE,
  )
  return {
    ...rest,
    ...(device.success ? { deviceId: device.data } : {}),
    targets: targetIds.map((targetId) => ({
      targetId,
      ...(Object.hasOwn(params, targetId) ? { params: params[targetId] } : {}),
    })),
    ...(overrides !== undefined ? { targetOverrides: overrides } : {}),
    ...(title !== undefined || body !== undefined
      ? {
          template: {
            ...(title !== undefined ? { title } : {}),
            ...(body !== undefined ? { body } : {}),
          },
        }
      : {}),
  }
}

type DeviceReportToParse = Pick<SaveSourceRuleInput, 'name' | 'enabled' | 'config' | 'delivery'>

export function parseDeviceReport(
  { name, enabled, config, delivery }: DeviceReportToParse,
  error: z.core.$ZodErrorMap,
): z.ZodSafeParseResult<NcDeviceReportRuleInput> {
  return NcDeviceReportRuleInputSchema.safeParse(
    {
      ...settingsOf(config),
      name: name.trim(),
      enabled,
      ...(delivery !== undefined ? { delivery } : {}),
    },
    { error },
  )
}

/** The form field an issue is about. */
export function formFieldOf(path: readonly PropertyKey[]): string {
  const [first, second] = path
  if (first === 'targets') return 'targetIds'
  if (first === 'template') return second === 'title' ? 'templateTitle' : 'templateBody'
  return String(first ?? '')
}
