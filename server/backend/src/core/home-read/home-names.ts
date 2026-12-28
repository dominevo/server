/**
 * What a person calls a thing, matched with what the home calls it (planning#1665). A person says
 * "the kitchen light" or "porta d'ingresso", not the name in the registry: the words may be in the
 * name, in the room or in the kind of thing, articles and prepositions do not count, and a word
 * matches its plural.
 */
import { getCatalogRegistry, SERVER_NAMESPACE } from '@dominevo/server/system'
import { CATALOG_LANGS, DeviceType, normalizeSearchText } from '@dominevo/types'
import { COVER_WORDS, coverWordsOf } from './cover-words.js'

export interface Named {
  readonly name: string
  readonly room: string | null
  /** What such a thing is called: {@link kindWordsOf}. */
  readonly kindWords: readonly string[]
}

export interface Found<T> {
  /** The best matches first; all of them are said by their name, or none is. */
  readonly best: readonly T[]
  /** Fits as well, but only with its room or its kind, while others fit by name. */
  readonly others: readonly T[]
}

/** Articles, prepositions and possessives of en, it and de, without accents. */
const SMALL_WORDS: ReadonlySet<string> = new Set(
  [
    'the a an of in on at to for from by with and my our',
    'il lo la i gli le l un uno una d di del dello della dell dei degli delle da dal dalla dall',
    'nel nello nella nell nei negli nelle al allo alla all ai agli alle su sul sulla sull sui sulle',
    'per con e ed mio mia miei mie',
    'der die das den dem des ein eine einen einem einer von vom im am ans auf zu zum zur und mit',
    'fur mein meine unser unsere',
  ]
    .join(' ')
    .split(' '),
)

const LIGHT = 'light lamp spotlight luce luci lampada lampadario faretto faro licht lampe leuchte'
const DOOR = 'door porta tur'
const CLIMATE = 'heating climate clima riscaldamento heizung klima'

const WORDS_OF_TYPE: Readonly<Partial<Record<DeviceType, string>>> = {
  [DeviceType.Camera]: 'camera cam telecamera videocamera kamera',
  [DeviceType.Light]: LIGHT,
  [DeviceType.Switch]: 'switch plug socket outlet interruttore presa schalter steckdose',
  [DeviceType.Siren]: 'siren alarm sirena allarme sirene',
  [DeviceType.AlarmPanel]: 'alarm allarme antifurto alarmanlage',
  [DeviceType.Sensor]: 'sensor sensore',
  [DeviceType.Climate]: `${CLIMATE} thermostat termostato conditioner condizionatore klimaanlage`,
  [DeviceType.WaterHeater]: 'boiler heater scaldabagno scaldacqua warmwasser',
  [DeviceType.Humidifier]: 'humidifier dehumidifier umidificatore deumidificatore luftbefeuchter',
  [DeviceType.HeatPump]: `${CLIMATE} pump pompa warmepumpe`,
  [DeviceType.Lock]: `lock serratura schloss ${DOOR}`,
  [DeviceType.Valve]: 'valve valvola ventil',
  [DeviceType.Fan]: 'fan ventilatore ventola ventilator lufter',
  [DeviceType.MediaPlayer]:
    'tv television speaker music televisore televisione cassa musica fernseher lautsprecher musik',
  [DeviceType.Vacuum]: 'vacuum robot aspirapolvere staubsauger saugroboter',
  [DeviceType.LawnMower]: 'mower lawnmower tosaerba rasaerba tagliaerba rasenmaher',
  [DeviceType.Dishwasher]: 'dishwasher lavastoviglie geschirrspuler spulmaschine',
  [DeviceType.Washer]: 'washer washing lavatrice waschmaschine',
  [DeviceType.Dryer]: 'dryer asciugatrice trockner',
  [DeviceType.PetFeeder]: 'feeder mangiatoia ciotola futterautomat',
  [DeviceType.PetFountain]: 'fountain fontanella trinkbrunnen',
}

/** The words for a type of thing: a contact sensor is a door or a window, a cover what its role says. */
export function kindWordsOf(
  type: DeviceType,
  hasContact = false,
  role: string | null = null,
): readonly string[] {
  if (type === DeviceType.Cover) return coverWordsOf(role)
  const words = (WORDS_OF_TYPE[type] ?? '').split(' ')
  return type === DeviceType.Sensor && hasContact
    ? [...words, ...`${DOOR} window finestra fenster`.split(' ')]
    : words
}

const wordsIn = (text: string): readonly string[] =>
  normalizeSearchText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')

/** The words that say something. "The" alone is kept: it is all there is. */
function askedWords(asked: string): readonly string[] {
  const all = wordsIn(asked)
  const telling = all.filter((word) => !SMALL_WORDS.has(word))
  return telling.length > 0 ? telling : all
}

/** The words of the catalogs, every language together: a person may ask in another one than theirs. */
const catalogWords = (key: string): readonly string[] =>
  CATALOG_LANGS.flatMap((lang) =>
    wordsIn(getCatalogRegistry().lookup(lang, SERVER_NAMESPACE, key) ?? ''),
  )

/** "All the cameras", "ogni telecamera": every one that fits, never a question back. */
export function saysAll(asked: string): boolean {
  const all = catalogWords('home-read.words.all')
  return wordsIn(asked).some((word) => all.includes(word))
}

/** Words that never say which one: "all" and "the home". */
const withoutVague = (words: readonly string[]): readonly string[] => {
  const vague = [...catalogWords('home-read.words.all'), ...catalogWords('home-read.words.home')]
  return words.filter((word) => !vague.includes(word))
}

/** Nothing in it says which one is meant: "tutte", "all of them", "*". */
export const meansEverything = (asked: string): boolean =>
  withoutVague(wordsIn(asked)).every((word) => SMALL_WORDS.has(word))

/** The words that say which one, without "the", "all" and "home". */
export const tellingWords = (asked: string): readonly string[] => withoutVague(askedWords(asked))

/** The kinds of cover the words mean; `null` = they name none, or two that no cover is at once. */
export function coverKindsSaid(asked: string): ReadonlySet<string> | null {
  const said = tellingWords(asked)
    .map((word) => [...COVER_WORDS].filter(([, known]) => fits(word, known, false) > 0))
    .map((fitting) => fitting.map(([kind]) => kind))
    .filter((kinds) => kinds.length > 0)
  const [first, ...rest] = said
  const all = (first ?? []).filter((kind) => rest.every((kinds) => kinds.includes(kind)))
  return all.length > 0 ? new Set(all) : null
}

/** Without the ending that changes in a plural: "luci" and "luce", "lights" and "light". */
function stemOf(word: string): string {
  const stem = word.replace(/(?:[aeo]s|en|er|s|n|[aeiou])$/, '')
  return stem.length >= 3 ? stem : word
}

const EXACT = 4
const SAME_STEM = 3
const PART = 2
const BY_ROOM_OR_KIND = 1

/**
 * How well a word is one of `known`: 0 = not at all. Part of a word counts for a name only, and a
 * vague word only as it is: "all" is not "Alley", "tutte" is not a room called "Tutti".
 */
function fits(word: string, known: readonly string[], parts: boolean): number {
  if (known.includes(word)) return EXACT
  if (withoutVague([word]).length === 0) return 0
  // "Curtain" ends like a plural itself.
  const isPlural = known.some((one) => `${one}s` === word || `${word}s` === one)
  if (isPlural || known.some((one) => stemOf(one) === stemOf(word))) return SAME_STEM
  const isPart = known.some(
    (one) => (word.length >= 3 && one.startsWith(word)) || (word.length >= 4 && one.includes(word)),
  )
  return parts && isPart ? PART : 0
}

interface Fit {
  readonly matched: number
  readonly score: number
  /** Said by its name alone, or by its kind alone. */
  readonly direct: boolean
}

function fitOf(thing: Named, asked: readonly string[]): Fit {
  const name = wordsIn(thing.name)
  const room = thing.room === null ? [] : wordsIn(thing.room)
  const found = asked.map((word) => {
    const byName = fits(word, name, true)
    if (byName > 0) return { by: 'name', score: byName }
    if (fits(word, thing.kindWords, false) > 0) return { by: 'kind', score: BY_ROOM_OR_KIND }
    return { by: fits(word, room, true) > 0 ? 'room' : null, score: BY_ROOM_OR_KIND }
  })
  const said = found.filter(({ by }) => by !== null)
  return {
    matched: said.length,
    // Of two that hold every word, the one with fewer other words is meant.
    score: said.reduce((sum, { score }) => sum + score, 0) - name.length / 100,
    direct:
      found.every(({ by }) => by === 'name' || by === 'kind') &&
      new Set(found.map(({ by }) => by)).size === 1,
  }
}

/** Every thing that all the words fit as they were said, "all" and "home" too. */
export const findInFull = <T>(
  things: readonly T[],
  asked: string,
  namedOf: (thing: T) => Named,
): Found<T> => fittingAll(things, askedWords(asked), namedOf)

/**
 * Every thing that all the words fit, the best first. "All the lights" is "the lights" when nothing
 * is called so; a word for all of them alone finds nothing, or a change could mean the whole home.
 */
export function findNamed<T>(
  things: readonly T[],
  asked: string,
  namedOf: (thing: T) => Named,
): Found<T> {
  const words = askedWords(asked)
  const found = findInFull(things, asked, namedOf)
  if (found.best.length > 0 || meansEverything(asked)) return found
  const telling = withoutVague(words)
  return telling.length < words.length ? fittingAll(things, telling, namedOf) : found
}

function fittingAll<T>(
  things: readonly T[],
  words: readonly string[],
  namedOf: (thing: T) => Named,
): Found<T> {
  const fitting = things
    .map((thing) => ({ thing, fit: fitOf(namedOf(thing), words) }))
    .filter(({ fit }) => words.length > 0 && fit.matched === words.length)
    .toSorted((a, b) => b.fit.score - a.fit.score)
  const direct = fitting.filter(({ fit }) => fit.direct)
  const rest = fitting.filter(({ fit }) => !fit.direct)
  const [best, others] = direct.length > 0 ? [direct, rest] : [rest, []]
  return { best: best.map(({ thing }) => thing), others: others.map(({ thing }) => thing) }
}

const pairsOf = (text: string): ReadonlySet<string> =>
  new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, at) => text.slice(at, at + 2)))

/** 0 to 1: how many pairs of letters two texts share, for a word that was misspelt or misheard. */
function alike(a: string, b: string): number {
  const [left, right] = [pairsOf(a), pairsOf(b)]
  const shared = [...left].filter((pair) => right.has(pair)).length
  return left.size + right.size === 0 ? 0 : (2 * shared) / (left.size + right.size)
}

/** The names nearest to what was asked, the nearest first: for an answer that found nothing. */
export function closestNames(
  things: readonly Named[],
  asked: string,
  most: number,
): readonly string[] {
  const words = askedWords(asked)
  const said = words.join(' ')
  const near = things.map((thing) => ({
    name: thing.name,
    near: fitOf(thing, words).matched + alike(said, askedWords(thing.name).join(' ')),
  }))
  const names = near.toSorted((a, b) => b.near - a.near).map(({ name }) => name)
  return [...new Set(names)].slice(0, most)
}
