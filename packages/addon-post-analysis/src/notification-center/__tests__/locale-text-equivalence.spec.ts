/**
 * Two sentences used to be chosen by a branch on the language
 * (`genericDeviceName`, `languageClause`); they are catalog texts now. The
 * digest was taken from the literals BEFORE they moved, so a word changed in
 * the move shows up here.
 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { genericDeviceName } from '../device-directory.js'
import { shippedNcTextCatalog } from '../text-catalog.js'

const OLD_LITERALS_DIGEST = '017f15a585cd0df361c70664036bd785afe3ec121c585e637c0915fc613ca27b'

describe('the sentences that moved from a language branch into the catalog', () => {
  it('read exactly as the literals did', () => {
    const texts = [
      genericDeviceName('en'),
      genericDeviceName('it'),
      shippedNcTextCatalog('en').text({ key: 'ruleAi.languageClause' }),
      shippedNcTextCatalog('it').text({ key: 'ruleAi.languageClause' }),
    ]
    const digest = createHash('sha256').update(JSON.stringify(texts)).digest('hex')
    expect(digest).toBe(OLD_LITERALS_DIGEST)
  })
})
