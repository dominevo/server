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
  incomingFromAddonUpdates,
  installedAddons,
  nodeLabel,
  serverUpdatedSentence,
  systemSubject,
  updateFact,
  type NcIncomingEvent,
  type NcSystemEventFacts,
} from './event-intake.js'
import type { NcNodeNameLookup } from './node-names.js'
import type { NcUpdateFact } from './update-list.js'
import type {
  NcNodeUpdateFailure,
  NcRolloutFailure,
  NcRolloutMessageRow,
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

/** The sentence a rollout with something that went wrong had before it became a list. */
function formerFailureKey(row: NcRolloutRow): string | undefined {
  const someFailed = row.nodes.some((node) => node.status === 'failed')
  if (row.stopped !== undefined) {
    return someFailed
      ? 'system.server-updated.body.someFailedStopped'
      : 'system.server-updated.body.stopped'
  }
  return someFailed ? 'system.server-updated.body.someFailed' : undefined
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
  const updates = rolloutUpdates(facts, row)
  const formerKey = formerFailureKey(row)
  // Read only by an operator's own words: the list has a row for each.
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
            updates,
            ...(formerKey !== undefined ? { formerBodyKey: formerKey } : {}),
            textParams: { ...system.textParams, ...failureParams },
          },
        },
      },
      { silent: ctx.silent, failure },
    )
  }
  const nodeIds = updated.map((node) => node.nodeId)
  const packageName = row.packageName ?? SERVER_PACKAGE
  const only = updated.length === 1 && updates.length === 1 ? updated[0] : undefined
  const former =
    formerKey ??
    (only === undefined ? undefined : serverUpdatedSentence(only.fromVersion, row.toVersion))
  const fromVersions = [...new Set(updated.flatMap((node) => node.fromVersion ?? []))]
  return rolloutIncoming(
    systemSubject({
      facts,
      kind: 'server-updated',
      subject: settledMessageId(row),
      titleKey:
        updated.length > 1 && row.toVersion !== undefined
          ? 'system.server-updated.title.nodes'
          : 'system.server-updated.title',
      bodyKey: 'system.server-updated.body.list',
      ...(former !== undefined ? { formerBodyKey: former } : {}),
      updates,
      textParams: {
        packageName,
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
        bodyKey: 'system.update-failed.body.list',
        formerBodyKey: 'system.update-failed.body.step',
        updates: [stoppedStep(facts, row, failure.step, failure.detail)],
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
  const node = row.nodes.find((known) => known.nodeId === nodeId)
  return rolloutIncoming(
    systemSubject({
      ...common,
      titleKey: 'system.update-failed.title',
      bodyKey: 'system.update-failed.body.list',
      formerBodyKey: `system.update-failed.body.${failure.reason}`,
      updates: [
        updateFact(facts, nodeId, {
          part: 'server',
          packageName,
          outcome: 'failed',
          failure: nodeFailureOf(failure),
          ...(node?.fromVersion !== undefined ? { fromVersion: node.fromVersion } : {}),
          ...(row.toVersion !== undefined ? { toVersion: row.toVersion } : {}),
        }),
      ],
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

/** Everything the rollout did, and what it did not: every server, every addon, the step it stopped at. */
function rolloutUpdates(facts: NcSystemEventFacts, row: NcRolloutRow): readonly NcUpdateFact[] {
  const packageName = row.packageName ?? SERVER_PACKAGE
  const servers = row.nodes
    .filter((node) => node.status !== 'updating')
    .map((node) =>
      updateFact(facts, node.nodeId, {
        part: 'server',
        packageName,
        ...(node.fromVersion !== undefined ? { fromVersion: node.fromVersion } : {}),
        ...(row.toVersion !== undefined ? { toVersion: row.toVersion } : {}),
        ...(node.status === 'updated'
          ? { outcome: 'installed' }
          : {
              outcome: 'failed',
              ...(node.failure !== undefined ? { failure: node.failure } : {}),
            }),
      }),
    )
  const { stopped } = row
  return [
    ...servers,
    ...(stopped === undefined ? [] : [stoppedStep(facts, row, stopped.step, stopped.detail)]),
    ...installedAddons(facts, row.addons),
  ]
}

/** A step of the job that is no node's server, under the hub: the hub ran it. */
function stoppedStep(
  facts: NcSystemEventFacts,
  row: NcRolloutRow,
  step: NcRolloutStep,
  detail: string,
): NcUpdateFact {
  return updateFact(facts, undefined, {
    part: step,
    packageName: row.packageName ?? SERVER_PACKAGE,
    outcome: 'failed',
    failure: { reason: 'stopped', detail },
    ...(row.toVersion !== undefined ? { toVersion: row.toVersion } : {}),
  })
}

/** Why it failed, without the node: a row that keeps it has its own. */
export function nodeFailureOf({
  nodeId: _node,
  ...failure
}: Exclude<NcRolloutFailure, { reason: 'step' }>): NcNodeUpdateFailure {
  return failure
}
