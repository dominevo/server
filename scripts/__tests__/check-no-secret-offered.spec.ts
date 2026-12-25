/** No status field that looks like a credential is offered for a condition or a value (planning#765). */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { evaluate, offeredSecrets, scanCapabilities } from '../check-no-secret-offered.ts'

const cap = (schema: z.ZodType) => [{ name: 'demo', status: { schema } }]

describe('check-no-secret-offered', () => {
  it('finds a text field whose name says credential, at any depth and in the items of a list', () => {
    const schema = z.object({
      token: z.string(),
      login: z.object({ password: z.string().nullable() }),
      guest: z.object({ code: z.string(), psw: z.union([z.string(), z.number()]) }),
      pin: z.number(),
    })
    const paths = ['demo.token', 'demo.login.password', 'demo.guest.psw', 'demo.pin']
    expect(offeredSecrets(cap(schema))).toEqual(paths)
    const list = { path: 'list', keyField: 'id', itemSchema: schema }
    const listed = [{ name: 'demo', status: { schema: z.object({}), itemArray: list } }]
    expect(offeredSecrets(listed)).toEqual(paths)
  })

  it('passes one that is declared secret, and what only tells whether there is one', () => {
    const schema = z.object({
      token: z.string().meta({ secret: true }),
      hasPassword: z.boolean(),
      tokenState: z.enum(['valid', 'expired']),
      tokenCount: z.number(),
      state: z.string(),
    })
    expect(offeredSecrets(cap(schema))).toEqual([])
  })

  it('asks for a reason, and drops an exception nothing needs any more', () => {
    expect(evaluate(['demo.token'], new Map())).toEqual({ found: ['demo.token'], stale: [] })
    expect(evaluate([], new Map([['demo.token', 'why']]))).toEqual({
      found: [],
      stale: ['demo.token'],
    })
  })

  it('reads the real capabilities, and they are clean', () => {
    const { fields, result } = scanCapabilities()
    expect(fields).toBeGreaterThan(100)
    expect(result).toEqual({ found: [], stale: [] })
  })
})
