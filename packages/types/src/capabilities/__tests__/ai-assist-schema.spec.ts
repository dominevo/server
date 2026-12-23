import { describe, expect, it } from 'vitest'
import {
  AI_SCHEMA_MAX_PROPERTIES,
  AiSchema,
  toJsonSchema,
  validateAgainstAiSchema,
} from '../ai-assist-schema.js'

const leaf = { type: 'string' } as const

function parsed(input: unknown): AiSchema {
  return AiSchema.parse(input)
}

describe('AiSchema: the closed subset', () => {
  it('accepts leaves, arrays of leaves, an object of leaves and an array of such objects', () => {
    const result = AiSchema.safeParse({
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 80 },
        mood: { type: 'enum', values: ['calm', 'tense'] },
        score: { type: 'integer', minimum: 0, maximum: 10 },
        ratio: { type: 'number', minimum: 0, maximum: 1 },
        done: { type: 'boolean' },
        tags: { type: 'array', items: leaf, maxItems: 5 },
        author: { type: 'object', properties: { name: leaf } },
        steps: { type: 'array', items: { type: 'object', properties: { text: leaf } } },
      },
    })
    expect(result.success).toBe(true)
  })

  it('refuses a third nesting level', () => {
    const inObject = AiSchema.safeParse({
      type: 'object',
      properties: {
        a: { type: 'object', properties: { b: { type: 'object', properties: { c: leaf } } } },
      },
    })
    expect(inObject.success).toBe(false)
    const inArrayItem = AiSchema.safeParse({
      type: 'object',
      properties: {
        a: {
          type: 'array',
          items: { type: 'object', properties: { b: { type: 'array', items: leaf } } },
        },
      },
    })
    expect(inArrayItem.success).toBe(false)
    const arrayOfArrays = AiSchema.safeParse({
      type: 'object',
      properties: { a: { type: 'array', items: { type: 'array', items: leaf } } },
    })
    expect(arrayOfArrays.success).toBe(false)
  })

  it('refuses an unknown keyword at every level', () => {
    const cases: readonly unknown[] = [
      { type: 'object', properties: { a: leaf }, additionalProperties: true },
      { type: 'object', properties: { a: { type: 'string', pattern: '.*' } } },
      {
        type: 'object',
        properties: { a: { type: 'integer', minimum: 0, maximum: 1, default: 0 } },
      },
      { type: 'object', properties: { a: { type: 'array', items: leaf, minItems: 1 } } },
      {
        type: 'object',
        properties: { a: { type: 'object', properties: { b: leaf }, required: [] } },
      },
      { type: 'object', properties: { a: { type: 'null' } } },
      { type: 'object', properties: { a: { $ref: '#/x' } } },
    ]
    for (const input of cases) expect(AiSchema.safeParse(input).success).toBe(false)
  })

  it('refuses an empty object, too many properties, an odd property name and an unbounded range', () => {
    expect(AiSchema.safeParse({ type: 'object', properties: {} }).success).toBe(false)
    const many = Object.fromEntries(
      Array.from({ length: AI_SCHEMA_MAX_PROPERTIES + 1 }, (_, i) => [`p${String(i)}`, leaf]),
    )
    expect(AiSchema.safeParse({ type: 'object', properties: many }).success).toBe(false)
    expect(AiSchema.safeParse({ type: 'object', properties: { 'a b': leaf } }).success).toBe(false)
    expect(
      AiSchema.safeParse({ type: 'object', properties: { a: { type: 'integer', minimum: 0 } } })
        .success,
    ).toBe(false)
    expect(
      AiSchema.safeParse({
        type: 'object',
        properties: { a: { type: 'integer', minimum: 5, maximum: 1 } },
      }).success,
    ).toBe(false)
  })
})

describe('validateAgainstAiSchema', () => {
  const schema = parsed({
    type: 'object',
    properties: {
      score: { type: 'integer', minimum: 0, maximum: 10 },
      ratio: { type: 'number', minimum: 0, maximum: 1 },
      mood: { type: 'enum', values: ['calm', 'tense'] },
      title: { type: 'string', maxLength: 5 },
      tags: { type: 'array', items: leaf, maxItems: 2 },
      author: { type: 'object', properties: { name: leaf } },
    },
  })
  const good = {
    score: 7,
    ratio: 0.5,
    mood: 'calm',
    title: 'hello',
    tags: ['a'],
    author: { name: 'n' },
  }

  it('passes a value that is exactly the schema', () => {
    expect(validateAgainstAiSchema(good, schema)).toEqual({ ok: true, value: good })
  })

  it('a value outside minimum / maximum is invalid (the 85 on a 0-10 scale)', () => {
    expect(validateAgainstAiSchema({ ...good, score: 85 }, schema)).toEqual({
      ok: false,
      violation: 'out-of-range',
      path: 'score',
    })
    expect(validateAgainstAiSchema({ ...good, score: -1 }, schema).ok).toBe(false)
    expect(validateAgainstAiSchema({ ...good, ratio: 1.01 }, schema).ok).toBe(false)
  })

  it('names each other violation by code and path, never by the value', () => {
    const table: readonly (readonly [unknown, string, string])[] = [
      ['a string', 'not-an-object', ''],
      [[good], 'not-an-object', ''],
      [null, 'not-an-object', ''],
      [{ ...good, extra: 1 }, 'unknown-property', ''],
      [{ ...good, author: { name: 'n', role: 'x' } }, 'unknown-property', 'author'],
      [{ ...good, author: 'n' }, 'wrong-type', 'author'],
      [{ ...good, score: 7.5 }, 'wrong-type', 'score'],
      [{ ...good, score: '7' }, 'wrong-type', 'score'],
      [{ ...good, ratio: Number.NaN }, 'wrong-type', 'ratio'],
      [{ ...good, mood: 'SENTINEL-angry' }, 'not-in-enum', 'mood'],
      [{ ...good, title: 'SENTINEL-too-long' }, 'too-long', 'title'],
      [{ ...good, tags: ['a', 'b', 'c'] }, 'too-many-items', 'tags'],
      [{ ...good, tags: ['a', 2] }, 'wrong-type', 'tags[1]'],
      [{ ...good, tags: 'a' }, 'wrong-type', 'tags'],
    ]
    for (const [value, violation, path] of table) {
      const result = validateAgainstAiSchema(value, schema)
      expect(result).toEqual({ ok: false, violation, path })
      expect(JSON.stringify(result)).not.toContain('SENTINEL')
    }
    const { score: _dropped, ...missing } = good
    expect(validateAgainstAiSchema(missing, schema)).toEqual({
      ok: false,
      violation: 'missing-property',
      path: 'score',
    })
  })

  it("an undeclared property name never reaches the result (it is the model's word)", () => {
    const result = validateAgainstAiSchema({ ...good, 'SENTINEL-name': 1 }, schema)
    expect(JSON.stringify(result)).not.toContain('SENTINEL')
  })
})

describe('toJsonSchema', () => {
  it('closes every object and requires every property', () => {
    const schema = parsed({
      type: 'object',
      properties: {
        mood: { type: 'enum', values: ['calm', 'tense'] },
        steps: { type: 'array', items: { type: 'object', properties: { n: { type: 'boolean' } } } },
      },
    })
    expect(toJsonSchema(schema)).toEqual({
      type: 'object',
      properties: {
        mood: { type: 'string', enum: ['calm', 'tense'] },
        steps: {
          type: 'array',
          maxItems: 50,
          items: {
            type: 'object',
            properties: { n: { type: 'boolean' } },
            required: ['n'],
            additionalProperties: false,
          },
        },
      },
      required: ['mood', 'steps'],
      additionalProperties: false,
    })
  })
})
