/**
 * A refused `ai-assist` input is logged by the transport with the validator's message
 * (planning#1520). That message must never repeat what a person wrote: every VALUE that can be
 * text is given a sentinel here and made invalid in every way its schema can refuse.
 *
 * A key NAME is repeated (an unknown key, a schema property name that does not fit): keys are
 * the app's structure, written by its developer, never a person's text.
 */
import { describe, expect, it } from 'vitest'
import { AiAssistGenerateInputSchema, AiAssistTranslateInputSchema } from '../ai-assist.cap.js'

const SENTINEL = 'SENTINEL-PERSON-TEXT-4d2e'
const ID = '0b0e1c7e-5d1c-4b5e-9a57-3c1f6f2a9d10'

const GENERATE = { requestId: ID, acceptedReach: 'hub-local', prompt: 'hi', languages: ['en'] }
const TRANSLATE = { requestId: ID, acceptedReach: 'hub-local', texts: ['hi'], from: 'en', to: 'it' }
const LONG = `${SENTINEL}${'x'.repeat(200_001)}`

const GENERATE_REFUSED: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['a prompt over the cap', { prompt: LONG }],
  ['a prompt that is not a string', { prompt: [SENTINEL] }],
  ['a prompt that is an object', { prompt: { text: SENTINEL } }],
  ['instructions over the cap', { instructions: LONG }],
  ['instructions of the wrong type', { instructions: { [SENTINEL.toLowerCase()]: SENTINEL } }],
  ['a language that is text', { languages: [`${SENTINEL} is my language`] }],
  ['languages as text', { languages: SENTINEL }],
  ['a request id that is text', { requestId: SENTINEL }],
  ['an app id that is text', { appId: `${SENTINEL} app` }],
  ['a reach that is text', { acceptedReach: SENTINEL }],
  ['an output cap that is text', { maxOutputChars: SENTINEL }],
  ['a schema that is text', { schema: SENTINEL }],
  [
    'a schema whose enum value is over the cap',
    { schema: { type: 'object', properties: { a: { type: 'enum', values: [LONG] } } } },
  ],
  [
    'a schema keyword with a text value',
    { schema: { type: 'object', properties: { a: { type: SENTINEL } } } },
  ],
  ['an unknown key with a text value', { system: SENTINEL }],
]

const TRANSLATE_REFUSED: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['a text over the cap', { texts: [LONG] }],
  ['texts as one text', { texts: SENTINEL }],
  ['a text that is an object', { texts: [{ text: SENTINEL }] }],
  ['a context over the cap', { context: LONG }],
  ['a source language that is text', { from: `${SENTINEL} ` }],
  ['a target language that is text', { to: SENTINEL.repeat(3) }],
  ['an unknown key with a text value', { glossary: SENTINEL }],
]

function refusal(result: { success: boolean; error?: { message: string; issues: unknown } }) {
  if (result.success || result.error === undefined) throw new Error('the input was accepted')
  return `${result.error.message}\n${JSON.stringify(result.error.issues)}`
}

describe('a refused ai-assist input never repeats a value', () => {
  it.each(GENERATE_REFUSED)('generate: %s', (_name, patch) => {
    const said = refusal(AiAssistGenerateInputSchema.safeParse({ ...GENERATE, ...patch }))
    expect(said).not.toContain(SENTINEL)
    expect(said.length).toBeLessThan(2000)
  })

  it.each(TRANSLATE_REFUSED)('translate: %s', (_name, patch) => {
    const said = refusal(AiAssistTranslateInputSchema.safeParse({ ...TRANSLATE, ...patch }))
    expect(said).not.toContain(SENTINEL)
    expect(said.length).toBeLessThan(2000)
  })

  it('a key name IS repeated, which is why no text may ever be a key', () => {
    const said = refusal(AiAssistGenerateInputSchema.safeParse({ ...GENERATE, [SENTINEL]: 1 }))
    expect(said).toContain(SENTINEL)
  })
})

describe('ai-assist: a language tag is a tag, not a place for text', () => {
  const TAG_35 = 'de-abcdefgh-abcdefgh-abcdefgh-abcde'

  it('accepts the longest tag there is and refuses a longer one, on every field that takes a tag', () => {
    expect(TAG_35).toHaveLength(35)
    expect(
      AiAssistGenerateInputSchema.safeParse({ ...GENERATE, languages: [TAG_35] }).success,
    ).toBe(true)
    expect(
      AiAssistTranslateInputSchema.safeParse({ ...TRANSLATE, from: TAG_35, to: 'zh-Hant-TW' })
        .success,
    ).toBe(true)
    const long = `${TAG_35}f`
    expect(AiAssistGenerateInputSchema.safeParse({ ...GENERATE, languages: [long] }).success).toBe(
      false,
    )
    expect(AiAssistTranslateInputSchema.safeParse({ ...TRANSLATE, from: long }).success).toBe(false)
    expect(AiAssistTranslateInputSchema.safeParse({ ...TRANSLATE, to: long }).success).toBe(false)
    const chain = `en-${Array.from({ length: 5000 }, () => 'ignoreit').join('-')}`
    expect(AiAssistGenerateInputSchema.safeParse({ ...GENERATE, languages: [chain] }).success).toBe(
      false,
    )
  })
})
