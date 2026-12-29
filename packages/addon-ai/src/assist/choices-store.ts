/**
 * What each person picked, per ability (planning#1665): one row of `assist-choices` per person. It
 * is what their app sends with a request; the hub never applies it to one that names no model.
 */
import {
  AI_CHOICE_ABILITIES,
  type AiAbilityWord,
  type AiAssistChoice,
  type AiAssistChoices,
  type AiChoiceAbility,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { aiRecordKinds } from '../record-kinds.js'
import { type StoredChoices, StoredChoicesSchema } from './choices-schema.js'

export const NO_CHOICES: StoredChoices = { choices: {}, ownFirst: true }

export function isChoiceAbility(word: AiAbilityWord): word is AiChoiceAbility {
  return AI_CHOICE_ABILITIES.some((ability) => ability === word)
}

/**
 * What a person reads: what they picked, also when it is not offered now. Another model answers only
 * when they choose it, so one that is gone is said and never replaced.
 */
export function choicesFor(stored: StoredChoices, offered: ReadonlySet<string>): AiAssistChoices {
  const of = (ability: AiChoiceAbility): AiAssistChoice => stored.choices[ability] ?? 'auto'
  const isGone = (choice: AiAssistChoice): boolean => choice !== 'auto' && !offered.has(choice)
  return {
    chat: of('chat'),
    talk: of('talk'),
    read: of('read'),
    'make-pictures': of('make-pictures'),
    notAvailable: AI_CHOICE_ABILITIES.filter((ability) => isGone(of(ability))),
    ownFirst: stored.ownFirst,
  }
}

export class ChoicesStore {
  /** The write running now and those before it, settled: two of one person must not lose either. */
  private turn: Promise<void> = Promise.resolve()

  constructor(private readonly kind: RecordKindHandle<StoredChoices>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): ChoicesStore {
    return new ChoicesStore(records.kind(aiRecordKinds['assist-choices']))
  }

  /** Throws when the row cannot be read: that is never "nothing picked". */
  async read(userId: string): Promise<StoredChoices> {
    const row = await this.kind.get(userId)
    return row === null ? NO_CHOICES : StoredChoicesSchema.parse(row.data)
  }

  setChoice(userId: string, ability: AiChoiceAbility, choice: AiAssistChoice): Promise<void> {
    return this.change(userId, (stored) => ({
      ...stored,
      choices: { ...stored.choices, [ability]: choice },
    }))
  }

  setOwnFirst(userId: string, ownFirst: boolean): Promise<void> {
    return this.change(userId, (stored) => ({ ...stored, ownFirst }))
  }

  /** Models that are gone: whoever picked one of them is on Automatic again. */
  forgetModels(userId: string, gone: ReadonlySet<string>): Promise<void> {
    return this.inTurn(async () => {
      const stored = await this.read(userId)
      const left = Object.entries(stored.choices).filter(([, choice]) => !gone.has(choice))
      if (left.length === Object.keys(stored.choices).length) return
      await this.kind.put({ id: userId, data: { ...stored, choices: Object.fromEntries(left) } })
    })
  }

  /** A person the hub no longer has. A repeat is harmless. */
  removePerson(userId: string): Promise<void> {
    return this.inTurn(async () => {
      await this.kind.delete(userId)
    })
  }

  private change(userId: string, next: (stored: StoredChoices) => StoredChoices): Promise<void> {
    return this.inTurn(async () => {
      await this.kind.put({ id: userId, data: next(await this.read(userId)) })
    })
  }

  private inTurn(write: () => Promise<void>): Promise<void> {
    const written = this.turn.then(write)
    this.turn = written.catch(() => undefined)
    return written
  }
}
