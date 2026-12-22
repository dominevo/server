/**
 * Vocabulary actions by id (D983). An action step names a vocabulary action
 * (`cover.open`), never a raw cap method; this is the one lookup that turns the
 * id into its cap, method and effect — and a persisted legacy `cap` + `method`
 * pair back into the action id when exactly one action matches.
 */
import { CAP_VOCABULARY_BY_NAME } from './vocabulary.js'
import type { LooseVocabAction, LooseVocabEffect, VocabEffectValue } from './types.js'

/** A vocabulary action with the cap that offers it. */
export interface IndexedVocabAction {
  readonly cap: string
  readonly action: LooseVocabAction
}

/** The state an action leads to, resolved against the args the step carries. */
export interface ActionEffect {
  readonly cap: string
  readonly field: string
  readonly value: VocabEffectValue
}

function buildIndex(): ReadonlyMap<string, IndexedVocabAction> {
  const byId = new Map<string, IndexedVocabAction>()
  for (const [cap, entry] of Object.entries(CAP_VOCABULARY_BY_NAME)) {
    if (entry.scope !== 'device') continue
    for (const action of entry.actions ?? []) byId.set(action.id, { cap, action })
  }
  return byId
}

let index: ReadonlyMap<string, IndexedVocabAction> | undefined

function actionIndex(): ReadonlyMap<string, IndexedVocabAction> {
  index ??= buildIndex()
  return index
}

/** Every vocabulary action id, with its cap. */
export function allVocabActions(): readonly IndexedVocabAction[] {
  return [...actionIndex().values()]
}

/** The vocabulary action with this id, or `undefined`. */
export function findVocabAction(actionId: string): IndexedVocabAction | undefined {
  return actionIndex().get(actionId)
}

/** Whether one tap can run an action: it must exist and take no value from the person. */
export type TapRunnableVocabAction =
  | { readonly status: 'ok'; readonly found: IndexedVocabAction }
  | { readonly status: 'unknown-action' }
  | { readonly status: 'action-needs-values' }

/**
 * The action a notification button may run. A tap carries no values, so an
 * action with open args (`cover.position`) is refused; the args the vocabulary
 * bakes in (`switch.on`) are fine.
 */
export function tapRunnableVocabAction(actionId: string): TapRunnableVocabAction {
  const found = findVocabAction(actionId)
  if (found === undefined) return { status: 'unknown-action' }
  if ((found.action.openArgs ?? []).length > 0) return { status: 'action-needs-values' }
  return { status: 'ok', found }
}

/**
 * The action id a stored `cap` + `method` (+ args) pair stands for, when
 * exactly ONE vocabulary action matches it: same cap, same method, and every
 * arg the action bakes in equals the stored one. Two matches (`cover.position`
 * and … none today, but `switch.on` / `switch.off` share a method and differ
 * by their baked arg) are told apart by the baked args; still ambiguous, or
 * none, gives `undefined`.
 */
export function vocabActionIdFor(
  cap: string,
  method: string,
  args: Readonly<Record<string, unknown>> | undefined,
): string | undefined {
  const matches = allVocabActions().filter(
    ({ cap: c, action }) =>
      c === cap &&
      action.method === method &&
      Object.entries(action.args ?? {}).every(
        ([key, value]) => JSON.stringify(args?.[key]) === JSON.stringify(value),
      ),
  )
  if (matches.length === 1) return matches[0]?.action.id
  // Several fit (an open-arg action beside baked ones): the most specific wins
  // only when it bakes strictly more args than every other.
  const baked = matches.map((m) => Object.keys(m.action.args ?? {}).length)
  const most = Math.max(...baked)
  const best = matches.filter((_, i) => baked[i] === most)
  return best.length === 1 ? best[0]?.action.id : undefined
}

function isLiteral(
  effect: LooseVocabEffect,
): effect is Extract<LooseVocabEffect, { value: VocabEffectValue }> {
  return 'value' in effect
}

/**
 * The state `actionId` leads to with these args, or `null` when the action
 * declares none (toggle, press, stop), is unknown, or the arg carrying the
 * value is missing.
 */
export function actionEffect(
  actionId: string,
  args: Readonly<Record<string, unknown>> | undefined,
): ActionEffect | null {
  const found = findVocabAction(actionId)
  const effect = found?.action.effect
  if (found === undefined || effect === undefined) return null
  if (isLiteral(effect)) return { cap: found.cap, field: effect.field, value: effect.value }
  const raw = args?.[effect.fromArg]
  if (typeof raw === 'number') {
    return { cap: found.cap, field: effect.field, value: raw * (effect.scale ?? 1) }
  }
  if (typeof raw === 'string' || typeof raw === 'boolean') {
    return { cap: found.cap, field: effect.field, value: raw }
  }
  return null
}

/** Why a step's vocabulary action cannot be performed. */
export type VocabActionRefusal = 'unknown-action' | 'not-offered' | 'device-missing'

/**
 * A command step names an action that does not exist, or a device that does
 * not offer it. Typed so a save boundary names the reason, not a string.
 */
export class VocabActionError extends Error {
  constructor(
    readonly reason: VocabActionRefusal,
    readonly actionId: string,
    message: string,
    readonly deviceId?: number,
    /** Position, in the list the check was handed, of the top-level step that names the device. */
    readonly stepIndex?: number,
  ) {
    super(message)
    this.name = 'VocabActionError'
  }
}

/** The cap method call a vocabulary action makes. */
export interface VocabCall {
  readonly cap: string
  readonly method: string
  /** The step's args with the args the action bakes in (those win). */
  readonly args: Readonly<Record<string, unknown>>
}

/**
 * The cap + method + args `actionId` calls with the step's (open) `args`.
 * THE one place a command step's action id becomes a cap method: the step
 * runner and a generated automation block call it when the step runs.
 * Throws {@link VocabActionError} (`unknown-action`).
 */
export function vocabCall(
  actionId: string,
  args: Readonly<Record<string, unknown>> | undefined,
): VocabCall {
  const found = findVocabAction(actionId)
  if (found === undefined) {
    throw new VocabActionError(
      'unknown-action',
      actionId,
      `"${actionId}" is not a vocabulary action id`,
    )
  }
  return {
    cap: found.cap,
    method: found.action.method,
    args: { ...args, ...found.action.args },
  }
}

/**
 * Refuse a device that does not offer `actionId`: its bound caps (the
 * per-binding walk, D12) do not include the action's cap. Throws
 * {@link VocabActionError} (`unknown-action` or `not-offered`).
 */
export function assertDeviceOffers(
  actionId: string,
  deviceId: number,
  deviceCaps: readonly string[],
  stepIndex?: number,
): void {
  const { cap } = vocabCall(actionId, undefined)
  if (!deviceCaps.includes(cap)) {
    throw new VocabActionError(
      'not-offered',
      actionId,
      `device ${deviceId} does not offer ${actionId} (needs cap "${cap}")`,
      deviceId,
      stepIndex,
    )
  }
}

/** The refusal for a step naming a device that is no longer in the registry. */
export function deviceMissingError(
  actionId: string,
  deviceId: number,
  stepIndex?: number,
): VocabActionError {
  return new VocabActionError(
    'device-missing',
    actionId,
    `device ${deviceId} no longer exists (named by a ${actionId} step): remove it or replace it`,
    deviceId,
    stepIndex,
  )
}
