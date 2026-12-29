/** What the steps of an Action do, in the words of the person's language, for its card (D1294). */
import {
  type ActionStep,
  type CatalogLang,
  findVocabAction,
  flattenActionSteps,
  type HomeChange,
  onForCeilingSeconds,
  renderVocabPhrase,
} from '@dominevo/types'
import { getCatalogRegistry, SERVER_NAMESPACE } from '@dominevo/server/system'
import { devicesInSteps } from './change-guards.js'
import { type NamedInRoom, toldApart } from './told-apart.js'

/** So many are said; the rest is counted. */
export const STEPS_SAID = 3

/** What the person calls things: whatever they do not see has no name here. */
export interface NamesSeen {
  readonly devices: ReadonlyMap<number, NamedInRoom>
  readonly areas: ReadonlyMap<string, string>
}

type FlatStep = ReturnType<typeof flattenActionSteps>[number]
type CommandStep = Extract<FlatStep, { kind: 'command' }>

const own = (key: string, lang: CatalogLang): string =>
  getCatalogRegistry().textOrEnglish(lang, SERVER_NAMESPACE, key) ?? key

/** A step that is switched off does not run, nor does what is inside it. */
function runningSteps(steps: readonly ActionStep[]): readonly FlatStep[] {
  const all = flattenActionSteps(steps)
  const off = new Set(
    all.filter(({ enabled }) => enabled === false).flatMap((step) => flattenActionSteps([step])),
  )
  return all.filter((step) => !off.has(step))
}

/** "Move Tapparella to 30% open"; "Set position: Tapparella" when its figure is only known as it runs. */
function commandWords({ actionId, args }: CommandStep, device: string, lang: CatalogLang): string {
  const action = findVocabAction(actionId)?.action
  if (action === undefined) return device
  const values = new Map([['device', device]])
  for (const { key, offer } of action.openArgs ?? []) {
    const value = args?.[key]
    const unit = offer.kind === 'number' ? offer.unit : undefined
    if (typeof value !== 'number' || (unit !== '%' && unit !== '°C')) {
      return `${renderVocabPhrase(action.label, lang, {})}: ${device}`
    }
    const shown = value.toLocaleString(lang, { maximumFractionDigits: 2 })
    values.set(key, unit === '%' ? `${shown}%` : `${shown} ${unit}`)
  }
  return renderVocabPhrase(action.phrase, lang, Object.fromEntries(values))
}

/** A length of time as a person says it: "5 minutes", "1 hour 30 minutes". */
function timeWords(seconds: number, lang: CatalogLang): string {
  const whole = Math.round(seconds)
  const parts: readonly (readonly [number, string])[] = [
    [Math.floor(whole / 3600), 'hour'],
    [Math.floor((whole % 3600) / 60), 'minute'],
    [whole % 60, 'second'],
  ]
  return parts
    .filter(([count]) => count > 0)
    .map(([count, unit]) =>
      new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'long' }).format(count),
    )
    .join(' ')
}

/**
 * When what a "Turn on" turned on goes off again; null when it stays on. A card starts an Action
 * without an area, and then the time alone counts: both are said.
 */
function offWords({ onFor }: CommandStep, lang: CatalogLang): string | null {
  if (onFor === undefined) return null
  if (typeof onFor.seconds !== 'number') return own('home-change.off-after-value', lang)
  const key = onFor.whenAreaEmpty === true ? 'home-change.off-area' : 'home-change.off-after'
  const time = timeWords(onForCeilingSeconds(onFor), lang)
  return own(key, lang).replace('{{time}}', () => time)
}

/** One thing an Action does. The same command on the same thing is one, however often it is written. */
interface Doing {
  readonly key: string
  /** `null` = this person does not see that thing. */
  readonly text: string | null
}

function commandsOf(
  step: CommandStep,
  names: ReadonlyMap<number, string>,
  areas: NamesSeen['areas'],
  lang: CatalogLang,
): readonly Doing[] {
  const { target } = step
  const what = JSON.stringify([step.actionId, step.args ?? null, step.onFor ?? null])
  const off = offWords(step, lang)
  const said = (name: string): string => {
    const words = commandWords(step, name, lang)
    return off === null ? words : `${words}, ${off}`
  }
  const doing = (on: string, name: string | undefined): Doing => ({
    key: `${what} ${on}`,
    text: name === undefined ? null : said(name),
  })
  if (target.kind === 'devices') return target.ids.map((id) => doing(`${id}`, names.get(id)))
  // The guard lets one such target through: every light, of the house or of an area.
  const area = target.kind === 'domain' ? target.areaId : undefined
  const all = own('home-change.all-lights', lang)
  if (area === undefined) return [doing('all', all)]
  const name = areas.get(area)
  return [doing(`all ${area}`, name === undefined ? undefined : `${all}: ${name}`)]
}

/** The devices of the steps by their names, two of one name by their rooms. */
function namesIn(steps: readonly ActionStep[], seen: NamesSeen): ReadonlyMap<number, string> {
  const known = devicesInSteps(steps).flatMap((id) => {
    const device = seen.devices.get(id)
    return device === undefined ? [] : [{ id, name: device.name, room: device.room }]
  })
  const names = toldApart(known)
  return new Map(known.map(({ id, name }, at) => [id, names[at] ?? name]))
}

/** `null`: it moves nothing and tells nobody. */
export function wordsOfSteps(
  steps: readonly ActionStep[],
  seen: NamesSeen,
  lang: CatalogLang,
): HomeChange['does'] {
  const names = namesIn(steps, seen)
  const all = runningSteps(steps).flatMap((step, at): readonly Doing[] => {
    if (step.kind === 'notify') {
      return [{ key: `notify ${at}`, text: own('home-change.notifies', lang) }]
    }
    return step.kind === 'command' ? commandsOf(step, names, seen.areas, lang) : []
  })
  const doings = new Map(all.map(({ key, text }) => [key, text]))
  if (doings.size === 0) return null
  // Two that read alike are said once and counted both.
  const said = new Set([...doings.values()].filter((text) => text !== null))
  const shown = [...said].slice(0, STEPS_SAID)
  return { steps: shown, more: doings.size - shown.length }
}
