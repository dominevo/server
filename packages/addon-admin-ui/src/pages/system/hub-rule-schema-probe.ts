/**
 * Does the HUB's rule router speak D642 — per-rule consumable thresholds?
 * (D642 review I2; D934 dropped the tank-kind probe.)
 *
 * The admin and the notification centre are self-contained bundles: they
 * load, and look current, on a hub whose `@dominevo/server` closure predates
 * D642. The hub's generated router validates rule input with the Zod schemas
 * of THAT closure, and it fails silently: it strips `consumableLowPercent`
 * (z.object drops unknown keys), so a rule saves "fine" and judges at 15 %.
 *
 * The probe is `previewTemplate` (pure, sends nothing, `view` access) with a
 * consumable kind in its context. An old router answers BAD_REQUEST; a D642+
 * router renders. Four answers, D315-style: a probe that has not answered is
 * `pending`, and one that failed for any other reason is `unknown`, never
 * "the hub is old".
 */
import type { NcRuleInput, NcTemplatePreviewInput } from '@dominevo/types'
import { useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'

export type HubRuleSchemaVerdict = 'pending' | 'current' | 'outdated' | 'unknown'

/** The one input the probe sends: a consumable kind in a device-events context. */
export const HUB_RULE_SCHEMA_PROBE: NcTemplatePreviewInput = {
  context: {
    family: 'rule',
    field: 'body',
    kind: 'device-events',
    systemEventKinds: ['device-consumable-low'],
  },
  template: { body: '{{deviceName}}' }, // i18n-ignore: template token in a probe payload
}

/** The tRPC error code on a rejected call, read without a cast. */
function trpcCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('data' in error)) return undefined
  const data: unknown = error.data
  if (typeof data !== 'object' || data === null || !('code' in data)) return undefined
  return typeof data.code === 'string' ? data.code : undefined
}

/** The verdict from the probe's query state. Pure. */
export function hubRuleSchemaVerdictOf(
  status: 'pending' | 'success' | 'error',
  error: unknown,
): HubRuleSchemaVerdict {
  if (status === 'pending') return 'pending'
  if (status === 'success') return 'current'
  return trpcCodeOf(error) === 'BAD_REQUEST' ? 'outdated' : 'unknown'
}

/** Ask the hub once (per 5 min); `enabled: false` asks nothing. */
export function useHubRuleSchemaVerdict(enabled: boolean): HubRuleSchemaVerdict {
  const system = useSystem()
  const query = useQuery({
    queryKey: ['nc', 'hub-rule-schema-probe'],
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () =>
      system.trpcClient.notificationRules.previewTemplate.mutate(HUB_RULE_SCHEMA_PROBE),
  })
  if (!enabled) return 'pending'
  return hubRuleSchemaVerdictOf(query.status, query.error)
}

/**
 * Does the hub's rule router KEEP a system event's consumable keys
 * (planning#1135)? An older closure strips them (z.object drops unknown keys),
 * so a rule saved with "only these consumables" would fire for EVERY one.
 * `previewTemplate` cannot see a stripped field, so this probe sends a rule
 * whose `consumableKeys` is DELIBERATELY invalid (an empty key): a router that
 * knows the field refuses it with a BAD_REQUEST naming `consumableKeys`; one
 * that does not strips it and answers. `previewStateSummary` is pure.
 */
export const HUB_CONSUMABLE_KEYS_PROBE: NcRuleInput = {
  name: 'probe', // i18n-ignore: probe payload, never shown
  enabled: true,
  delivery: 'system-event',
  targets: [],
  media: {},
  throttle: { cooldownSec: 60, scope: 'rule-device' },
  priority: 3,
  conditions: { systemEvent: { kinds: ['device-consumable-low'], consumableKeys: [''] } },
}

function messageOf(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('message' in error)) return ''
  return typeof error.message === 'string' ? error.message : ''
}

/** The verdict from the keys probe's query state. Pure. */
export function hubConsumableKeysVerdictOf(
  status: 'pending' | 'success' | 'error',
  error: unknown,
): HubRuleSchemaVerdict {
  if (status === 'pending') return 'pending'
  // The invalid key was stripped and the rule accepted: the router predates the field.
  if (status === 'success') return 'outdated'
  const refusedTheKey =
    trpcCodeOf(error) === 'BAD_REQUEST' && messageOf(error).includes('consumableKeys')
  return refusedTheKey ? 'current' : 'unknown'
}

/** Ask the hub once (per 5 min); `enabled: false` asks nothing. */
export function useHubConsumableKeysVerdict(enabled: boolean): HubRuleSchemaVerdict {
  const system = useSystem()
  const query = useQuery({
    queryKey: ['nc', 'hub-consumable-keys-probe'],
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () =>
      system.trpcClient.notificationRules.previewStateSummary.mutate({
        rule: HUB_CONSUMABLE_KEYS_PROBE,
      }),
  })
  if (!enabled) return 'pending'
  return hubConsumableKeysVerdictOf(query.status, query.error)
}
