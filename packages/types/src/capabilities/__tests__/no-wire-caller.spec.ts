/**
 * No capability method takes a top-level `caller` from whoever calls it: the hub's router states it,
 * from the session. The parent of an addon counts on it, and refuses a call that carries one
 * whatever the capability (`child-call-refusal.ts`), so a method that declared the field could not
 * be called by any addon. Name such a field after what it is instead.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ALL_CAPABILITY_DEFINITIONS } from '../../generated/capability-router-map.js'
import { expandCapMethods } from '../capability-definition.js'

/** The top-level field names an input may carry, through whatever wraps the object. */
function fieldsOf(schema: unknown): readonly string[] {
  if (schema instanceof z.ZodObject) return Object.keys(schema.shape)
  if (schema instanceof z.ZodUnion) return schema.options.flatMap(fieldsOf)
  if (schema instanceof z.ZodIntersection) {
    return [schema.def.left, schema.def.right].flatMap(fieldsOf)
  }
  if (schema instanceof z.ZodPipe) return [schema.def.in, schema.def.out].flatMap(fieldsOf)
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodReadonly
  ) {
    return fieldsOf(schema.def.innerType)
  }
  return []
}

describe('the inputs of the capabilities', () => {
  it('are read through what wraps them', () => {
    const wrapped = z.object({ a: z.string() }).optional()
    const either = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('x'), caller: z.string() }),
      z.object({ kind: z.literal('y') }),
    ])
    expect(fieldsOf(wrapped)).toEqual(['a'])
    expect(fieldsOf(either)).toContain('caller')
    expect(fieldsOf(z.intersection(wrapped, either).readonly())).toContain('caller')
  })

  it('declare no `caller`', () => {
    const methods = ALL_CAPABILITY_DEFINITIONS.flatMap((def) =>
      Object.entries(expandCapMethods(def)).map(([name, { input }]) => ({
        method: `${def.name}.${name}`,
        fields: fieldsOf(input),
      })),
    )
    expect(methods.filter(({ fields }) => fields.length > 0).length).toBeGreaterThan(1_000)
    expect(
      methods.filter(({ fields }) => fields.includes('caller')).map(({ method }) => method),
    ).toEqual([])
  })
})
