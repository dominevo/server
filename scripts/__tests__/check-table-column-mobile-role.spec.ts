import { describe, expect, it } from 'vitest'
import { findColumnFindings, inScope } from '../check-table-column-mobile-role'

const def = (cols: string): string => `export const t = { columns: [${cols}] }`

describe('check-table-column-mobile-role', () => {
  it('scopes rn-app and headless sources, not specs', () => {
    expect(inScope('packages/addon-provider-zigbee-z2m/src/rn-app/mesh-table.ts')).toBe(true)
    expect(inScope('packages/ui-library/src/headless/table-model.ts')).toBe(true)
    expect(inScope('packages/addon-provider-zigbee-z2m/src/rn-app/__tests__/x.spec.ts')).toBe(false)
    expect(inScope('packages/addon-admin-ui/src/pages/A.tsx')).toBe(false)
  })

  it('refuses a column without a mobile role', () => {
    const found = findColumnFindings(
      def(
        "{ id: 'a', label: 'A', mobile: 'primary', value: (r) => r.a }, { id: 'b', label: 'B', value: (r) => r.b }",
      ),
    )
    expect(found.map((f) => f.message)).toEqual(['column without a `mobile` role'])
  })

  it('accepts a complete list and refuses an unknown role', () => {
    expect(
      findColumnFindings(def("{ id: 'a', mobile: 'primary' }, { id: 'b', mobile: 'sheet' }")),
    ).toEqual([])
    expect(
      findColumnFindings(def("{ id: 'a', mobile: 'primary' }, { id: 'b', mobile: 'wide' }")),
    ).toHaveLength(1)
  })

  it('wants exactly one primary and at most three keep', () => {
    expect(findColumnFindings(def("{ id: 'a', mobile: 'keep' }"))[0]?.message).toMatch(
      /exactly one/,
    )
    expect(
      findColumnFindings(def("{ id: 'a', mobile: 'primary' }, { id: 'b', mobile: 'primary' }")),
    ).toHaveLength(1)
    const four = ["'a'", "'b'", "'c'", "'d'"].map((k) => `{ id: ${k}, mobile: 'keep' }`).join(',')
    expect(
      findColumnFindings(def(`{ id: 'p', mobile: 'primary' }, ${four}`)).map((f) => f.message),
    ).toEqual([expect.stringMatching(/more than 3/)])
  })
})
