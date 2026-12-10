/**
 * The `device-command` button: ONE vocabulary action (D983) on ONE device, run
 * by a tap on the token plane (D47).
 *
 * This is the one place such a button is drafted and the one place a draft is
 * signed and registered, for both callers: a rule delivery (the climate window
 * "off" button, through `mintButtons`) and a notification sent outside a rule
 * (an automation's or an Action's notify step, through the cap method
 * `notification-rules.mintDeviceCommandButtons`, D1155).
 */

import { randomUUID } from 'node:crypto'
import {
  tapRunnableVocabAction,
  type IScopedLogger,
  type NcDeviceCommandButton,
  type NcDeviceCommandButtonDropReason,
  type NcMintDeviceCommandButtonsInput,
  type NcMintDeviceCommandButtonsResult,
  type NotificationAction,
} from '@dominevo/types'
import { actionTtlMs, type NcActionGrant, type NcActionTokenRegistry } from './action-token.js'
import type { NotificationCenterDeps } from './center-deps.js'

/**
 * One button on its way to a phone: the id its callback carries, how long that
 * callback lives, and the grant to register once the expiry is known.
 *
 * The grant is a THUNK because the URL is signed over `(id, exp)` and the
 * expiry differs per family — a disarm link outlives its notification by five
 * minutes, a snooze one by an hour.
 */
export interface NcButtonDraft {
  readonly id: string
  readonly ttlMs: number
  readonly grant: (expiresAt: number) => NcActionGrant
}

export interface DeviceCommandDraftInput {
  readonly deviceId: number
  /** The vocabulary action id, e.g. `climate.off`. */
  readonly vocabActionId: string
  /** The button id, for the audit line. */
  readonly actionId: string
  readonly targetId: string
}

/** The draft of one `device-command` button: a fresh token id and the grant it freezes. */
export function deviceCommandDraft(input: DeviceCommandDraftInput): NcButtonDraft {
  const id = randomUUID()
  return {
    id,
    ttlMs: actionTtlMs({ kind: 'device-command' }),
    grant: (expiresAt) => ({
      kind: 'device-command',
      id,
      vocabActionId: input.vocabActionId,
      deviceId: input.deviceId,
      actionId: input.actionId,
      targetId: input.targetId,
      expiresAt,
    }),
  }
}

/** What signing a draft needs: the URL signer, the token registry and the clock. */
export interface DraftSigner {
  readonly mint: NonNullable<NotificationCenterDeps['mintActionUrl']>
  readonly actionTokens: Pick<NcActionTokenRegistry, 'put'>
}

/**
 * Sign one draft's callback URL and register its grant. `null` = this install
 * has no externally-reachable address, and NOTHING was registered: a token is
 * never stored for a button that was not sent.
 */
export async function signButtonDraft(
  signer: DraftSigner,
  draft: NcButtonDraft,
  now: number,
): Promise<string | null> {
  const expMs = now + draft.ttlMs
  const url = await signer.mint({ id: draft.id, expMs })
  if (url === null) return null
  signer.actionTokens.put(draft.grant(expMs))
  return url
}

/** What the authored-button mint reads off the centre. */
export interface DeviceCommandMintHost {
  readonly actionTokens: Pick<NcActionTokenRegistry, 'put'>
  readonly deps: Pick<NotificationCenterDeps, 'mintActionUrl' | 'actuate'> & {
    readonly dispatcher: Pick<NotificationCenterDeps['dispatcher'], 'listTargets'>
  }
  readonly logger: IScopedLogger
  readonly now: () => number
}

interface DroppedButton {
  readonly id: string
  readonly reason: NcDeviceCommandButtonDropReason
}

/**
 * Whether the target can show a button at all. A kind with NO button budget
 * (`maxActions: 0`) is link-only, and a rule delivery drops its buttons the
 * same way. An unreadable or unknown target is UNKNOWN, not "no buttons": the
 * notifier's own degrade engine decides at send time.
 */
async function isLinkOnlyTarget(host: DeviceCommandMintHost, targetId: string): Promise<boolean> {
  try {
    const targets = await host.deps.dispatcher.listTargets()
    return targets.find((t) => t.id === targetId)?.maxActions === 0
  } catch (err) {
    host.logger.debug('notification targets unreadable — button budget unknown', {
      meta: { targetId, error: String(err) },
    })
    return false
  }
}

/**
 * Mint the buttons a caller outside a rule asked for. Never throws for a
 * button it cannot mint: each one is returned in `dropped` with its reason and
 * logged, because a button must not cost the notification.
 *
 * No ownership gate, unlike the buttons the centre adds by itself: here the
 * operator placed THIS button on THIS target, as with a rule's own Action
 * buttons.
 */
export async function mintDeviceCommandButtons(
  host: DeviceCommandMintHost,
  input: NcMintDeviceCommandButtonsInput,
): Promise<NcMintDeviceCommandButtonsResult> {
  const dropped: DroppedButton[] = []
  const drop = (button: NcDeviceCommandButton, reason: NcDeviceCommandButtonDropReason): void => {
    dropped.push({ id: button.id, reason })
    host.logger.info('notification carries no device-command button', {
      tags: { deviceId: button.deviceId },
      meta: { reason, buttonId: button.id, actionId: button.actionId, targetId: input.targetId },
    })
  }
  const dropAll = (reason: NcDeviceCommandButtonDropReason): NcMintDeviceCommandButtonsResult => {
    for (const button of input.buttons) drop(button, reason)
    return { actions: [], dropped }
  }

  const mint = host.deps.mintActionUrl
  if (host.deps.actuate === undefined) return dropAll('no-actuator')
  if (mint === undefined) return dropAll('no-public-url')
  if (await isLinkOnlyTarget(host, input.targetId)) return dropAll('link-only-target')

  const signer: DraftSigner = { mint, actionTokens: host.actionTokens }
  const now = host.now()
  const actions: NotificationAction[] = []
  const seen = new Set<string>()
  for (const button of input.buttons) {
    if (seen.has(button.id)) continue
    seen.add(button.id)
    const runnable = tapRunnableVocabAction(button.actionId)
    if (runnable.status !== 'ok') {
      drop(button, runnable.status)
      continue
    }
    const url = await signButtonDraft(
      signer,
      deviceCommandDraft({
        deviceId: button.deviceId,
        vocabActionId: button.actionId,
        actionId: button.id,
        targetId: input.targetId,
      }),
      now,
    )
    if (url === null) {
      drop(button, 'no-public-url')
      continue
    }
    actions.push({ id: button.id, label: button.label, url, mode: 'background' })
    host.logger.info('device-command button minted for a notification', {
      tags: { deviceId: button.deviceId },
      meta: { buttonId: button.id, actionId: button.actionId, targetId: input.targetId },
    })
  }
  return { actions, dropped }
}
