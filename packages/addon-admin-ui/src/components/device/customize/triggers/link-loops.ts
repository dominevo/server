/**
 * Links that switch each other for ever (planning#1714). A device only starts a link when its
 * state CHANGES, so two switches that follow each other come to rest once both are in the same
 * state. They can still swing when one is switched back before the other has answered; the engine's
 * brake ends that (`link-brake.ts` in `@dominevo/types`), so such a pair is saved, with a note.
 * What has no state to rest in is a circle that brings a state back AND its opposite: "A on turns
 * B on, B on turns A off, A off turns B off, B off turns A on". Such a link is refused.
 *
 * The links are read as a graph: a node is one state of one field, an edge says a change to it
 * causes a change to another. The states of an endless circle are the ones that can come back
 * after their own opposite, through states that do the same; the rest is dropped until nothing
 * more goes. Only what the links themselves cause is seen: a device that switches itself off, or
 * an automation made elsewhere, is not a link.
 */
import {
  actionEffect,
  findVocabAction,
  type LinkedTriggerActionParams,
  type LinkedTriggerSource,
} from '@dominevo/types'
import { canTurnOff } from '../../../device-do-action/turn-off'

/** A field of a device in one of its two states. */
interface StateNode {
  readonly deviceId: number
  readonly cap: string
  readonly field: string
  readonly value: boolean
}

/** What a change of state causes. */
interface Caused {
  /** Every state it can lead to. */
  readonly may: ReadonlySet<string>
  /** The ones it leads to each time: a toggle leads to one of its two, nobody knows which. */
  readonly will: ReadonlySet<string>
}
type Graph = ReadonlyMap<string, Caused>

function keyOf({ deviceId, cap, field, value }: StateNode): string {
  return [deviceId, cap, field, String(value)].join('|')
}

function oppositeOf(key: string): string {
  const parts = key.split('|')
  return [...parts.slice(0, -1), parts.at(-1) === 'true' ? 'false' : 'true'].join('|')
}

function deviceOf(key: string): number {
  return Number(key.split('|')[0])
}

function sourceNode(source: LinkedTriggerSource): readonly string[] {
  if (source.kind !== 'device-becomes' || typeof source.becomes !== 'boolean') return []
  const { deviceId, cap, fieldPath: field, becomes: value } = source
  return [keyOf({ deviceId, cap, field, value })]
}

const NOTHING: Caused = { may: new Set(), will: new Set() }

/** One state, both one after the other for an "on" that goes off again, or either for a toggle. */
function causedBy({ targetDeviceId, action, onForSeconds }: LinkedTriggerActionParams): Caused {
  const { actionId, args } = action
  const effect = actionEffect(actionId, args)
  if (effect !== null) {
    if (typeof effect.value !== 'boolean') return NOTHING
    const node = { deviceId: targetDeviceId, cap: effect.cap, field: effect.field }
    const held = onForSeconds !== undefined && canTurnOff(actionId)
    const states = new Set([
      keyOf({ ...node, value: effect.value }),
      ...(held ? [keyOf({ ...node, value: !effect.value })] : []),
    ])
    return { may: states, will: states }
  }
  const found = findVocabAction(actionId)
  if (found === undefined) return NOTHING
  const either = (found.action.sideEffects ?? []).flatMap((side) =>
    'negate' in side
      ? [true, false].map((value) =>
          keyOf({ deviceId: targetDeviceId, cap: found.cap, field: side.field, value }),
        )
      : [],
  )
  return { may: new Set(either), will: new Set() }
}

function graphOf(links: readonly LinkedTriggerActionParams[]): Graph {
  const edges = links.flatMap((link) =>
    link.sources.flatMap(sourceNode).map((from) => ({ from, caused: causedBy(link) })),
  )
  const from = (state: string, which: keyof Caused): ReadonlySet<string> =>
    new Set(edges.flatMap((e) => (e.from === state ? [...e.caused[which]] : [])))
  return new Map(
    [...new Set(edges.map((e) => e.from))].map((state) => [
      state,
      { may: from(state, 'may'), will: from(state, 'will') },
    ]),
  )
}

/** Every state a change to `from` leads to, through the states of `within` only. */
function reachable(graph: Graph, from: string, within: ReadonlySet<string>): ReadonlySet<string> {
  const seen = new Set<string>()
  const open = [from]
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    for (const next of graph.get(at)?.may ?? []) {
      if (seen.has(next) || !within.has(next)) continue
      seen.add(next)
      open.push(next)
    }
  }
  return seen
}

/** The states that come back for ever; empty when every chain of these links ends. */
function endlessStates(graph: Graph): ReadonlySet<string> {
  let kept: ReadonlySet<string> = new Set(graph.keys())
  for (;;) {
    const within = kept
    const next = new Set(
      [...within].filter((node) => {
        const reached = reachable(graph, node, within)
        const opposite = oppositeOf(node)
        return (
          reached.has(node) &&
          (reached.has(opposite) ||
            [...reached].some((state) => graph.get(state)?.will.has(opposite) === true))
        )
      }),
    )
    if (next.size === within.size) return next
    kept = next
  }
}

/**
 * The devices that would switch each other for ever once `link` is added to `others`; empty when
 * it closes no such circle. A circle `link` has no part in is not its business. A link that is
 * switched off counts too: switching it on again asks nothing.
 */
export function endlessLoopOf(
  link: LinkedTriggerActionParams,
  others: readonly LinkedTriggerActionParams[],
): readonly number[] {
  const graph = graphOf([...others, link])
  const endless = endlessStates(graph)
  if (![...causedBy(link).may].some((node) => endless.has(node))) return []
  const circle = link.sources
    .flatMap(sourceNode)
    .filter((node) => endless.has(node))
    .flatMap((node) => [...reachable(graph, node, endless)])
  return [...new Set(circle.map(deviceOf))]
}

/** Whether `link` can be part of a circle: a state starts it, and it changes one. */
export function canCloseCircle(link: LinkedTriggerActionParams): boolean {
  return link.sources.flatMap(sourceNode).length > 0 && causedBy(link).may.size > 0
}

/** Whether what `link` commands can lead to one of these states. */
function changes(
  link: LinkedTriggerActionParams,
  sources: readonly LinkedTriggerSource[],
): boolean {
  const { may } = causedBy(link)
  return sources.flatMap(sourceNode).some((state) => may.has(state))
}

/** The links of `others` that lead to the state that starts `link`, and start from one it leads to. */
export function followersOf(
  link: LinkedTriggerActionParams,
  others: readonly LinkedTriggerActionParams[],
): readonly LinkedTriggerActionParams[] {
  return others.filter((other) => changes(link, other.sources) && changes(other, link.sources))
}

/** Whether nobody knows beforehand where `link` leads (a toggle): the engine does not make up for it after a pause. */
export function hasUnknownResult({ action }: LinkedTriggerActionParams): boolean {
  return actionEffect(action.actionId, action.args) === null
}
