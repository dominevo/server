/**
 * What a rollout says (planning#1580): one message when it settled, and one for
 * each node that did not make it, at once.
 *
 * Both reuse the kinds the operator's rules already name (`server-updated`,
 * `addon-updated`), and carry the kinds the same facts used to travel under in
 * `alsoKinds`, so a rule that names only one of them still gets the one message.
 */
import type { NcSystemEventKind } from '@dominevo/types'
import {
  addonUpdateLines,
  incomingFromAddonUpdates,
  nodeLabel,
  systemSubject,
  type NcIncomingEvent,
  type NcSystemEventFacts,
} from './event-intake.js'
import type { NcNodeNameLookup } from './node-names.js'
import type { NcRolloutNode, NcRolloutRow } from './update-rollout-store.js'

/** Why a node did not make it. */
export type NcRolloutFailure =
  /** It came back, on another version. */
  | { readonly reason: 'other-version'; readonly runningVersion: string }
  /** Nothing confirmed the version within the deadline. */
  | { readonly reason: 'unconfirmed' }
  /** The cluster-update job stopped at it. */
  | { readonly reason: 'stopped'; readonly detail: string }

export interface NcRolloutMessageContext {
  readonly now: number
  readonly nodeName: NcNodeNameLookup
  /** Deliver without a sound (a success at night). */
  readonly silent: boolean
}

/** One message per rollout: the rule's own cooldown must not swallow it (a day has several). */
function rolloutIncoming(
  event: NcIncomingEvent,
  extra: { readonly silent?: boolean; readonly alsoKinds?: readonly NcSystemEventKind[] },
): NcIncomingEvent {
  const system = event.subject.systemEvent
  if (system === undefined) return event
  const alsoKinds = (extra.alsoKinds ?? []).filter((kind) => kind !== system.kind)
  return {
    ...event,
    controls: { ...event.controls, bypassCooldown: true },
    subject: {
      ...event.subject,
      systemEvent: {
        ...system,
        ...(alsoKinds.length > 0 ? { alsoKinds } : {}),
        ...(extra.silent === true ? { silent: true as const } : {}),
      },
    },
  }
}

/** `null` when there is nothing good to say: every node failed, each one already announced. */
export function rolloutSettledIncoming(
  row: NcRolloutRow,
  ctx: NcRolloutMessageContext,
): NcIncomingEvent | null {
  const updated = row.nodes.filter((node) => node.status === 'updated')
  const failed = row.nodes.filter((node) => node.status === 'failed')
  const facts: NcSystemEventFacts = {
    // Deterministic: a crash between the send and the forget re-sends the same record.
    eventId: `${row.id}:${row.startedAt}`,
    timestamp: ctx.now,
    category: 'update.rollout',
    data: {
      nodes: row.nodes,
      addons: row.addons,
      ...(row.packageName !== undefined ? { packageName: row.packageName } : {}),
      ...(row.toVersion !== undefined ? { toVersion: row.toVersion } : {}),
    },
    nodeName: ctx.nodeName,
  }
  if (updated.length === 0) {
    const addonsOnly = incomingFromAddonUpdates(facts, row.addons, ctx.nodeName)
    if (addonsOnly === null) return null
    return rolloutIncoming(addonsOnly, { silent: ctx.silent })
  }
  const label = (nodeId: string): string => nodeLabel(facts, nodeId)
  const nodeIds = updated.map((node) => node.nodeId)
  const packageName = row.packageName ?? '@dominevo/server'
  const addonLines = addonUpdateLines(facts, row.addons)
  const only =
    updated.length === 1 && addonLines.length === 0 && failed.length === 0 ? updated[0] : undefined
  const list = [
    ...updated.map(
      (node) => `${label(node.nodeId)}: ${transition(node.fromVersion, row.toVersion)}`,
    ),
    ...addonLines,
  ].join('\n')
  return rolloutIncoming(
    systemSubject({
      facts,
      kind: 'server-updated',
      subject: `${row.id}:${row.startedAt}`,
      titleKey:
        updated.length > 1 && row.toVersion !== undefined
          ? 'system.server-updated.title.nodes'
          : 'system.server-updated.title',
      bodyKey:
        only !== undefined
          ? singleNodeBodyKey(only, row.toVersion)
          : failed.length > 0
            ? 'system.server-updated.body.someFailed'
            : 'system.server-updated.body.list',
      textParams: {
        packageName,
        list,
        nodes: updated.map((node) => label(node.nodeId)).join(', '),
        count: String(updated.length),
        ...(failed.length > 0
          ? { names: failed.map((node) => label(node.nodeId)).join(', ') }
          : {}),
        ...(only !== undefined ? { nodeId: only.nodeId, nodeName: label(only.nodeId) } : {}),
        ...(only?.fromVersion !== undefined ? { fromVersion: only.fromVersion } : {}),
        ...(row.toVersion !== undefined ? { toVersion: row.toVersion } : {}),
      },
      textCount: updated.length,
      packageName,
      packageNames: [...new Set([packageName, ...row.addons.map((addon) => addon.packageName)])],
      ...(only !== undefined ? { nodeId: only.nodeId } : {}),
      nodeIds,
    }),
    {
      silent: ctx.silent,
      alsoKinds: ['node-updating', ...(row.addons.length > 0 ? (['addon-updated'] as const) : [])],
    },
  )
}

/** A node that did not make it: named, on its own, never silent. */
export function rolloutFailureIncoming(
  row: NcRolloutRow,
  nodeId: string,
  failure: NcRolloutFailure,
  ctx: Omit<NcRolloutMessageContext, 'silent'> & {
    /** When this attempt began: a second attempt that fails is news again. */
    readonly attemptAt: number
  },
): NcIncomingEvent {
  const facts: NcSystemEventFacts = {
    eventId: `update-failed:${nodeId}:${row.id}:${ctx.attemptAt}`,
    timestamp: ctx.now,
    category: 'update.rollout',
    data: { nodeId, updateFailed: failure.reason },
    nodeName: ctx.nodeName,
  }
  const packageName = row.packageName ?? '@dominevo/server'
  return rolloutIncoming(
    systemSubject({
      facts,
      kind: 'server-updated',
      subject: facts.eventId,
      titleKey: 'system.update-failed.title',
      bodyKey: `system.update-failed.body.${failure.reason}`,
      textParams: {
        packageName,
        nodeId,
        nodeName: nodeLabel(facts, nodeId),
        toVersion: row.toVersion ?? '',
        ...(failure.reason === 'other-version' ? { currentVersion: failure.runningVersion } : {}),
        ...(failure.reason === 'stopped' ? { message: failure.detail } : {}),
      },
      packageName,
      nodeId,
      nodeIds: [nodeId],
    }),
    { alsoKinds: ['node-updating'] },
  )
}

function singleNodeBodyKey(node: NcRolloutNode, toVersion: string | undefined): string {
  if (toVersion === undefined) return 'system.server-updated.body.plain'
  return node.fromVersion === undefined
    ? 'system.server-updated.body.toOnly'
    : 'system.server-updated.body'
}

/** "1.2.499 → 1.2.500", or "→ 1.2.500" when the version before is not known (D313). */
function transition(from: string | undefined, to: string | undefined): string {
  const target = `→ ${to ?? '?'}`
  return from === undefined ? target : `${from} ${target}`
}
