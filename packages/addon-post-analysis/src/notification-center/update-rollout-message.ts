/**
 * What a rollout says (planning#1580): one message when it settled, and one for
 * each failure, at once.
 *
 * Both reuse the kinds the operator's rules already name (`server-updated`,
 * `addon-updated`), and carry the kinds the same facts used to travel under in
 * `alsoKinds`, so a rule that names only one of them still gets the one message.
 *
 * A message that names a failure is marked `failure`: a rule's own template was
 * written for an update that went through, and would word it as one.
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
import type {
  NcRolloutFailure,
  NcRolloutMessageRow,
  NcRolloutNode,
  NcRolloutRow,
  NcRolloutStep,
} from './update-rollout-store.js'

const SERVER_PACKAGE = '@dominevo/server'

export interface NcRolloutMessageContext {
  readonly now: number
  readonly nodeName: NcNodeNameLookup
  /** Deliver without a sound (a success at night). */
  readonly silent: boolean
}

/** One message per rollout: the rule's own cooldown must not swallow it (a day has several). */
function rolloutIncoming(
  event: NcIncomingEvent,
  extra: {
    readonly silent?: boolean
    readonly failure?: boolean
    readonly alsoKinds?: readonly NcSystemEventKind[]
  },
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
        ...(extra.failure === true ? { failure: true as const } : {}),
      },
    },
  }
}

/** The outbox record of a settled rollout: the same one at every offer, so it is sent once. */
export function settledMessageId(row: NcRolloutRow): string {
  return `${row.id}:${row.startedAt}`
}

/** The outbox record of a failure. `attemptAt`: a second attempt that fails is news again. */
export function failureMessageId(
  row: NcRolloutRow,
  failure: NcRolloutFailure,
  attemptAt: number,
): string {
  const at = failure.reason === 'step' ? failure.step : failure.nodeId
  return `update-failed:${at}:${row.id}:${attemptAt}`
}

/** The words of a kept message, built again at every offer. */
export function rolloutMessageIncoming(
  message: NcRolloutMessageRow,
  nodeName: NcNodeNameLookup,
): NcIncomingEvent | null {
  return message.failure === undefined
    ? rolloutSettledIncoming(message.rollout, {
        now: message.at,
        nodeName,
        silent: message.silent,
      })
    : rolloutFailureIncoming(message, message.failure, nodeName)
}

/** The body that lists what landed, and what did not when something did not. */
function listBodyKey(row: NcRolloutRow, plain: string): string {
  const someFailed = row.nodes.some((node) => node.status === 'failed')
  if (row.stopped !== undefined) {
    return someFailed
      ? 'system.server-updated.body.someFailedStopped'
      : 'system.server-updated.body.stopped'
  }
  return someFailed ? 'system.server-updated.body.someFailed' : plain
}

/** `null` when there is nothing good to say: every failure was already announced. */
export function rolloutSettledIncoming(
  row: NcRolloutRow,
  ctx: NcRolloutMessageContext,
): NcIncomingEvent | null {
  const updated = row.nodes.filter((node) => node.status === 'updated')
  const failed = row.nodes.filter((node) => node.status === 'failed')
  const facts: NcSystemEventFacts = {
    eventId: settledMessageId(row),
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
  const failure = failed.length > 0 || row.stopped !== undefined
  const label = (nodeId: string): string => nodeLabel(facts, nodeId)
  const failureParams = {
    ...(failed.length > 0 ? { names: failed.map((node) => label(node.nodeId)).join(', ') } : {}),
    ...(row.stopped !== undefined ? { message: row.stopped.detail } : {}),
  }
  if (updated.length === 0) {
    const addonsOnly = incomingFromAddonUpdates(facts, row.addons, ctx.nodeName)
    const system = addonsOnly?.subject.systemEvent
    if (addonsOnly === null || system === undefined) return null
    return rolloutIncoming(
      {
        ...addonsOnly,
        subject: {
          ...addonsOnly.subject,
          systemEvent: {
            ...system,
            bodyKey: listBodyKey(row, 'system.addon-updated.body'),
            textParams: { ...system.textParams, ...failureParams },
          },
        },
      },
      { silent: ctx.silent, failure },
    )
  }
  const nodeIds = updated.map((node) => node.nodeId)
  const packageName = row.packageName ?? SERVER_PACKAGE
  const addonLines = addonUpdateLines(facts, row.addons)
  const only = updated.length === 1 && addonLines.length === 0 && !failure ? updated[0] : undefined
  const fromVersions = [...new Set(updated.flatMap((node) => node.fromVersion ?? []))]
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
      subject: settledMessageId(row),
      titleKey:
        updated.length > 1 && row.toVersion !== undefined
          ? 'system.server-updated.title.nodes'
          : 'system.server-updated.title',
      bodyKey:
        only !== undefined
          ? singleNodeBodyKey(only, row.toVersion)
          : listBodyKey(row, 'system.server-updated.body.list'),
      textParams: {
        packageName,
        list,
        nodes: updated.map((node) => label(node.nodeId)).join(', '),
        count: String(updated.length),
        ...failureParams,
        // A rule's own words name the node and the version it left: with several, all of them.
        nodeId: nodeIds.join(', '),
        nodeName: updated.map((node) => label(node.nodeId)).join(', '),
        ...(fromVersions.length > 0 ? { fromVersion: fromVersions.join(', ') } : {}),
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
      failure,
      alsoKinds: ['node-updating', ...(row.addons.length > 0 ? (['addon-updated'] as const) : [])],
    },
  )
}

const STEP_TITLE_KEY: Readonly<Record<NcRolloutStep, string>> = {
  addons: 'system.update-failed.title.addons',
  backup: 'system.update-failed.title.backup',
  job: 'system.update-failed.title.job',
}

/** What did not make it: named, on its own, never silent. */
function rolloutFailureIncoming(
  message: NcRolloutMessageRow,
  failure: NcRolloutFailure,
  nodeName: NcNodeNameLookup,
): NcIncomingEvent {
  const row = message.rollout
  const facts: NcSystemEventFacts = {
    eventId: message.id,
    timestamp: message.at,
    category: 'update.rollout',
    data: {
      updateFailed: failure.reason,
      ...(failure.reason === 'step' ? { step: failure.step } : { nodeId: failure.nodeId }),
    },
    nodeName,
  }
  const packageName = row.packageName ?? SERVER_PACKAGE
  const common = { facts, kind: 'server-updated' as const, subject: message.id, packageName }
  const toVersion = row.toVersion ?? ''
  if (failure.reason === 'step') {
    return rolloutIncoming(
      systemSubject({
        ...common,
        titleKey: STEP_TITLE_KEY[failure.step],
        bodyKey: 'system.update-failed.body.step',
        textParams: { packageName, toVersion, message: failure.detail },
        // The hub ran it; it is not what failed.
        nodeIds: ['hub'],
      }),
      {
        failure: true,
        alsoKinds: [
          'node-updating',
          ...(failure.step === 'addons' ? ['addon-updated' as const] : []),
        ],
      },
    )
  }
  const { nodeId } = failure
  return rolloutIncoming(
    systemSubject({
      ...common,
      titleKey: 'system.update-failed.title',
      bodyKey: `system.update-failed.body.${failure.reason}`,
      textParams: {
        packageName,
        nodeId,
        nodeName: nodeLabel(facts, nodeId),
        toVersion,
        ...(failure.reason === 'other-version' ? { currentVersion: failure.runningVersion } : {}),
        ...(failure.reason === 'stopped' ? { message: failure.detail } : {}),
      },
      nodeId,
      nodeIds: [nodeId],
    }),
    { failure: true, alsoKinds: ['node-updating'] },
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
