/**
 * `parseCapFile` — device-bound detection reads the INPUT argument only.
 *
 * The parser used to regex-test the whole `method(...)` text, output schema
 * included, so an inline `deviceId: z.number()` in an OUTPUT row (a per-camera
 * entry in a list the method returns) silently marked the method device-bound
 * and routed it through the device proxy. `pipelineOrchestrator.rebalance` had
 * to declare its skip schema outside the method to dodge it.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseAllCaps, parseCapFile } from '../lib/parse-cap.js'

const CAP = `
import { z } from 'zod'
import { method, type CapabilityDefinition } from '../capability.js'

export const probeCapability = {
  name: 'probe-thing',
  scope: 'system',
  methods: {
    /** Output-only deviceId: a per-camera row in what the method RETURNS. */
    listSkips: method(
      z.void(),
      z.object({
        migrated: z.number(),
        skipped: z.array(z.object({ deviceId: z.number(), reason: z.string() })).default([]),
      }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Input deviceId: genuinely device-bound. */
    getOne: method(z.object({ deviceId: z.number() }), z.string()),
    /** Input carries a device, the output carries another — still device-bound. */
    both: method(
      z.object({ deviceId: z.number(), nodeId: z.string() }),
      z.array(z.object({ deviceId: z.number() })),
      { kind: 'query' },
    ),
    /** No deviceId anywhere. */
    plain: method(z.object({ nodeId: z.string() }), z.void(), { kind: 'mutation' }),
  },
} as const satisfies CapabilityDefinition
`

describe('parseCapFile — device-bound detection', () => {
  let dir = ''

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-cap-'))
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), CAP)
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('an OUTPUT-only deviceId does not make a method device-bound', () => {
    const info = parseCapFile(dir, 'probe.cap.ts')
    const bound = Object.fromEntries((info?.methods ?? []).map((m) => [m.name, m.deviceBound]))
    expect(bound).toEqual({ listSkips: false, getOne: true, both: true, plain: false })
  })

  it('still reads the kind from anywhere in the call', () => {
    const info = parseCapFile(dir, 'probe.cap.ts')
    const kinds = Object.fromEntries((info?.methods ?? []).map((m) => [m.name, m.kind]))
    expect(kinds).toEqual({
      listSkips: 'mutation',
      getOne: 'query',
      both: 'query',
      plain: 'mutation',
    })
  })
})

const CAP_WITH_METHODS_FIELD = `
import { z } from 'zod'
import { method, type CapabilityDefinition } from '../capability.js'

/** A schema FIELD named methods, declared before the methods block. */
const InfoSchema = z.object({
  methods: z.array(z.enum(['device-code', 'proxy'])).optional(),
})
const NameSchema = z.object({ name: z.string() })

export const probeCapability = {
  name: 'probe-thing',
  scope: 'system',
  methods: {
    list: method(z.void(), z.array(InfoSchema)),
    add: method(NameSchema, z.void(), { kind: 'mutation' }),
  },
} as const satisfies CapabilityDefinition
`

describe('parseCapFile — the methods block', () => {
  let dir = ''

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-cap-'))
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), CAP_WITH_METHODS_FIELD)
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('a schema field named `methods` is not the methods block', () => {
    const info = parseCapFile(dir, 'probe.cap.ts')
    expect((info?.methods ?? []).map((m) => `${m.name}:${m.kind}`)).toEqual([
      'list:query',
      'add:mutation',
    ])
  })
})

const METHOD_INTERNAL = `
import { z } from 'zod'
import { method, type CapabilityDefinition } from '../capability.js'

export const probeCapability = {
    name: 'probe-thing',
    scope: 'system',
    methods: {
        read: method(z.void(), z.string()),
        release: method(z.object({ deviceId: z.number() }), z.void(), {
            kind: 'mutation',
            internal: true,
        }),
    },
} as const satisfies CapabilityDefinition
`

const CAP_INTERNAL = `
import { z } from 'zod'
import { method, type CapabilityDefinition } from '../capability.js'

export const probeCapability = {
\tname: 'probe-thing',
\tscope: 'system',
\tinternal: true,
\tmethods: {
\t\tread: method(z.void(), z.string()),
\t},
} as const satisfies CapabilityDefinition
`

describe('parseCapFile — internal at cap level vs method level', () => {
  let dir = ''

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-cap-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('a method-level internal flags that method only, never the cap (any indent)', () => {
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), METHOD_INTERNAL)
    const info = parseCapFile(dir, 'probe.cap.ts')
    expect(info?.internal).toBe(false)
    expect(Object.fromEntries((info?.methods ?? []).map((m) => [m.name, m.internal]))).toEqual({
      read: false,
      release: true,
    })
  })

  it('a cap-level internal flags the cap, not its methods (tab indent)', () => {
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), CAP_INTERNAL)
    const info = parseCapFile(dir, 'probe.cap.ts')
    expect(info?.internal).toBe(true)
    expect(info?.methods.map((m) => m.internal)).toEqual([false])
  })
})

/**
 * `kind` is read TEXTUALLY from the options literal. A method whose options are a shared constant
 * or hide `kind` behind a spread used to be generated as a query without a word: a run that costs
 * tokens became a GET that clients cache and retry (`aiAssist.generate`, planning#1520).
 */
function capWithOptions(options: string): string {
  return `
import { z } from 'zod'
import { method, type CapabilityDefinition } from '../capability.js'

const RUN = { kind: 'mutation', auth: 'protected' } as const
const KIND = 'mutation'
const kind = 'mutation'

export const probeCapability = {
  name: 'probe-thing',
  scope: 'system',
  methods: {
    run: method(z.object({ text: z.string() }), z.string(), ${options}),
  },
} as const satisfies CapabilityDefinition
`
}

describe('parseCapFile — a kind it cannot read is refused, by name', () => {
  let dir = ''

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parse-cap-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function parse(options: string): ReturnType<typeof parseCapFile> {
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), capWithOptions(options))
    return parseCapFile(dir, 'probe.cap.ts')
  }

  it('refuses options that are a bare identifier', () => {
    expect(() => parse('RUN')).toThrow(/probe-thing\.run\b.*kind/s)
  })

  it('refuses options whose kind is hidden behind a spread', () => {
    expect(() => parse('{ ...RUN }')).toThrow(/probe-thing\.run\b.*kind/s)
    expect(() => parse("{ ...RUN, auth: 'admin' }")).toThrow(/probe-thing\.run\b.*kind/s)
  })

  it('does not take a kind nested inside an option for the method kind', () => {
    expect(() => parse("{ ...RUN, access: { kind: 'query' } }")).toThrow(/probe-thing\.run\b/)
  })

  it('reads an inline kind next to a spread', () => {
    expect(parse("{ kind: 'mutation', ...RUN }")?.methods[0]?.kind).toBe('mutation')
    expect(parse("{ ...RUN, kind: 'subscription' }")?.methods[0]?.kind).toBe('subscription')
  })

  it('refuses a kind that is named but is not a literal it can read', () => {
    expect(() => parse("{ kind: KIND, auth: 'admin' }")).toThrow(/probe-thing\.run\b.*kind/s)
    expect(() => parse("{ kind, auth: 'admin' }")).toThrow(/probe-thing\.run\b.*kind/s)
    expect(() => parse('{ kind }')).toThrow(/probe-thing\.run\b.*kind/s)
    expect(() => parse("{ 'kind': KIND }")).toThrow(/probe-thing\.run\b.*kind/s)
    expect(() => parse("{ ['kind']: 'mutation' }")).toThrow(/probe-thing\.run\b.*kind/s)
    expect(() => parse("{ kind: 'mutations' }")).toThrow(/probe-thing\.run\b.*kind/s)
    // Named unreadably, the inline one after it must not rescue it silently either way round.
    expect(() => parse('{ kind: KIND, ...RUN }')).toThrow(/probe-thing\.run\b.*kind/s)
  })

  it('reads a quoted kind key and a literal marked as const', () => {
    expect(parse("{ 'kind': 'mutation' }")?.methods[0]?.kind).toBe('mutation')
    expect(parse('{ "kind": "subscription", auth: \'admin\' }')?.methods[0]?.kind).toBe(
      'subscription',
    )
    expect(parse("{ kind: 'mutation' as const }")?.methods[0]?.kind).toBe('mutation')
  })

  it('a comma inside a generic does not shift the arguments', () => {
    const generic = (options: string): string =>
      capWithOptions(options).replace(
        'z.object({ text: z.string() }), z.string()',
        'z.custom<Map<string, number>>(), z.custom<Record<string, Array<[a: string, b: number]>>>()',
      )
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), generic("{ kind: 'mutation' }"))
    expect(parseCapFile(dir, 'probe.cap.ts')?.methods[0]?.kind).toBe('mutation')
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), generic('RUN'))
    expect(() => parseCapFile(dir, 'probe.cap.ts')).toThrow(/not an object literal/)
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), generic('{ ...RUN }'))
    expect(() => parseCapFile(dir, 'probe.cap.ts')).toThrow(/spread/)
  })

  it('a comparison or an arrow in an argument is not a generic', () => {
    const src = capWithOptions("{ kind: 'mutation' }").replace(
      'z.object({ text: z.string() })',
      'z.number().refine((n) => n < 3 && n > 1, { message: "a, b" })',
    )
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), src)
    expect(parseCapFile(dir, 'probe.cap.ts')?.methods[0]?.kind).toBe('mutation')
  })

  it('a quote inside a regex literal does not swallow the options', () => {
    const withRegex = (regex: string, options: string): string =>
      capWithOptions(options).replace('z.string() })', `z.string().regex(${regex}) })`)
    for (const regex of ["/^['x]/", '/^["x]/u', '/^[`/]+$/', "/it's, \\/ a/", "/[\\]']/gi"]) {
      fs.writeFileSync(path.join(dir, 'probe.cap.ts'), withRegex(regex, "{ kind: 'mutation' }"))
      expect(parseCapFile(dir, 'probe.cap.ts')?.methods[0]?.kind, regex).toBe('mutation')
      fs.writeFileSync(path.join(dir, 'probe.cap.ts'), withRegex(regex, 'RUN'))
      expect(() => parseCapFile(dir, 'probe.cap.ts'), regex).toThrow(/not an object literal/)
    }
  })

  it('a division is not a regex literal', () => {
    const src = capWithOptions("{ kind: 'mutation' }").replace(
      'z.object({ text: z.string() })',
      "z.number().max(LIMIT / 2).min(1 / 4, 'a, b')",
    )
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), src)
    expect(parseCapFile(dir, 'probe.cap.ts')?.methods[0]?.kind).toBe('mutation')
  })

  it('refuses a call whose quote never closes instead of reading a query', () => {
    const src = capWithOptions("{ kind: 'mutation' }").replace(
      'z.string() })',
      "z.string().max(N, 'it) })",
    )
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), src)
    expect(() => parseCapFile(dir, 'probe.cap.ts')).toThrow(/probe-thing\.run\b.*never closes/s)
  })

  it('refuses a kind behind a getter or a setter', () => {
    expect(() => parse("{ get kind() { return 'mutation' } }")).toThrow(
      /probe-thing\.run\b.*getter/s,
    )
    expect(() => parse("{ auth: 'admin', get 'kind'() { return 'mutation' } }")).toThrow(
      /probe-thing\.run\b.*getter/s,
    )
    expect(() => parse("{ get ['kind']() { return 'mutation' } }")).toThrow(
      /probe-thing\.run\b.*getter/s,
    )
    expect(() => parse('{ set kind(value) {} }')).toThrow(/probe-thing\.run\b.*kind/s)
    // A getter does not hide behind an inline kind either.
    expect(() => parse("{ kind: 'query', get kind() { return 'mutation' } }")).toThrow(/getter/)
    // An option merely called `get` is an option.
    expect(parse("{ get: 1, kind: 'mutation' }")?.methods[0]?.kind).toBe('mutation')
  })

  it('says so when it cannot tell which argument is the options', () => {
    const src = capWithOptions("{ kind: 'mutation' }, EXTRA")
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), src)
    expect(() => parseCapFile(dir, 'probe.cap.ts')).toThrow(/probe-thing\.run\b.*4 arguments/s)
  })

  it('keeps the query default for a literal with no spread and for no options at all', () => {
    expect(parse("{ auth: 'admin' }")?.methods[0]?.kind).toBe('query')
    fs.writeFileSync(path.join(dir, 'probe.cap.ts'), capWithOptions('X').replace(', X),', '),'))
    expect(parseCapFile(dir, 'probe.cap.ts')?.methods[0]?.kind).toBe('query')
  })
})

describe('the real capability files', () => {
  const capsDir = path.resolve(__dirname, '../../packages/types/src/capabilities')

  it('every cap parses: no method hides its kind', () => {
    expect(parseAllCaps(capsDir).length).toBeGreaterThan(100)
  })

  it('ai-assist generate and translate are mutations (a run is never a cacheable GET)', () => {
    const info = parseCapFile(capsDir, 'ai-assist.cap.ts')
    const kinds = Object.fromEntries((info?.methods ?? []).map((m) => [m.name, m.kind]))
    expect(kinds).toMatchObject({ generate: 'mutation', translate: 'mutation' })
  })
})
