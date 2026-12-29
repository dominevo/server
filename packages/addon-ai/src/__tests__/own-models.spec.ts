/** Which models of an account its person is shown. */
import { AI_OWN_MAX_MODELS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { foundModelsOf } from '../own/own-models.js'
import { type OwnService, ownServiceOf } from '../own/services.js'

function service(name: string): OwnService {
  const found = ownServiceOf(name)
  if (found === null) throw new Error(`${name} is not on the list`)
  return found
}

describe('foundModelsOf', () => {
  const openai = service('openai')
  const known = openai.type.models.map(({ id }) => id)

  it('puts the ones the hub knows first, and suggests no more than three of them', () => {
    const listed = ['zz-unknown', ...known.toReversed()].map((id) => ({ id }))
    const { models, suggested } = foundModelsOf(openai, listed)
    expect(models.map(({ model }) => model)).toEqual([...known, 'zz-unknown'])
    expect([...suggested]).toEqual(known.slice(0, 3))
  })

  it('leaves out what holds no conversation, what is there twice and what has no usable name', () => {
    const listed = ['text-embedding-3', 'whisper-1', 'gpt-image-1', '', 'x'.repeat(500), 'a', 'a']
    const { models, suggested } = foundModelsOf(
      openai,
      listed.map((id) => ({ id })),
    )
    expect(models.map(({ model }) => model)).toEqual(['a'])
    expect([...suggested]).toEqual(['a'])
  })

  it('a ticked model stays in a list that is cut', () => {
    const listed = Array.from({ length: AI_OWN_MAX_MODELS + 5 }, (_, i) => ({ id: `m-${i}` }))
    const last = `m-${AI_OWN_MAX_MODELS + 4}`
    expect(foundModelsOf(openai, listed).models.map(({ model }) => model)).not.toContain(last)
    const { models } = foundModelsOf(openai, listed, new Set([last]))
    expect(models).toHaveLength(AI_OWN_MAX_MODELS)
    expect(models.map(({ model }) => model)).toContain(last)
  })
})
