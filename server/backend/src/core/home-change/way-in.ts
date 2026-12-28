/**
 * Whether a thing is called like a way into the house (D1294). A cover or a switch may come without a
 * role that says what it moves: then its own name, that of what it belongs to and its room do. Pure.
 */
import { normalizeSearchText } from '@dominevo/types'
import { tellingWords } from '../home-read/home-names.js'

const WORDS: ReadonlySet<string> = new Set(
  (
    'gate gates door doors doorlock lock porta porte puerta tor tore tur turen box sbarra basculante ' +
    'barrier schranke barriere serratura elettroserratura apriporta apricancello turoffner ' +
    'hoftor gartentor einfahrtstor einfahrttor rolltor schiebetor haupttor ' +
    'carraio carraia carrabile einfahrt zufahrt driveway portillon verja ' +
    'haustur eingangstur wohnungstur kellertur hintertur gartentur nebentur'
  ).split(' '),
)
/** The way in itself, and as often the name of the room behind it. */
const HALL_WORDS: ReadonlySet<string> = new Set(
  (
    'ingresso ingressi entrata entrate entrance entry entryway ' +
    'eingang haupteingang hauseingang entree entrada'
  ).split(' '),
)
/** A word that begins so: "garagentor", "cancelletto", "portoncino". */
const STEMS = ['garag', 'cancell', 'porton', 'portail'] as const
/** Such a word at the end of a longer one: "frontdoor", "drivewaygate". */
const ENDINGS = /(?:door|gate)$/
const NO_WAY_IN: ReadonlySet<string> = new Set(['indoor', 'outdoor'])
/** The shutter of a french window covers it. */
const FRENCH_WINDOW = /\bport[ae] ?finestr[ae]\b/g

const isWayInWord = (word: string): boolean =>
  WORDS.has(word) ||
  STEMS.some((stem) => word.startsWith(stem)) ||
  (ENDINGS.test(word) && !NO_WAY_IN.has(word))

/** "cover_garage2" has the word "garage". */
const wordsOf = (text: string): readonly string[] =>
  normalizeSearchText(text)
    .replace(FRENCH_WINDOW, ' ')
    .split(/[^\p{L}]+/u)

/** What a device, what it belongs to or its room is called: by any word of it. */
export const isWayIn = (text: string): boolean =>
  wordsOf(text).some((word) => isWayInWord(word) || HALL_WORDS.has(word))

/** What a person asks for: "the shutter of the hall" is a shutter, and each device found is judged itself. */
export const asksForWayIn = (text: string): boolean => wordsOf(text).some(isWayInWord)

/** Nothing but a way in: "the garage doors", and not "the lamp at the door". */
export const asksOnlyForWayIn = (text: string): boolean =>
  asksForWayIn(text) && tellingWords(text).every((word) => isWayIn(word))
