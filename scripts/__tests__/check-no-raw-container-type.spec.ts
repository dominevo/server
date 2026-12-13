import { describe, expect, it } from 'vitest'
import { findRawContainerComparisons } from '../check-no-raw-container-type.js'

function file(rel: string, content: string): { rel: string; content: string } {
  return { rel, content }
}

describe('check-no-raw-container-type', () => {
  it('refuses a raw enum comparison, in either direction and either polarity', () => {
    const found = findRawContainerComparisons([
      file('packages/x/src/a.ts', 'if (d.type === DeviceType.Container) a()\n'),
      file('packages/x/src/b.ts', 'return type !== DeviceType.Container\n'),
      file('packages/x/src/c.ts', 'if (DeviceType.Container === t) c()\n'),
    ])
    expect(found.map((f) => f.file)).toEqual([
      'packages/x/src/a.ts',
      'packages/x/src/b.ts',
      'packages/x/src/c.ts',
    ])
  })

  it('refuses the string form only when the operand names a type', () => {
    const found = findRawContainerComparisons([
      file('packages/x/src/a.ts', "if (parent.type === 'container') a()\n"),
      file('packages/x/src/b.tsx', "const c = deviceTypeStr === 'container'\n"),
      file('packages/x/src/c.ts', "if (reason === 'container') c()\n"),
      file('packages/x/src/d.ts', "if (equipment.kind !== 'container') continue\n"),
    ])
    expect(found.map((f) => f.file)).toEqual(['packages/x/src/a.ts', 'packages/x/src/b.tsx'])
  })

  it('lets a record key, a creation, a comment and an arrow through', () => {
    const found = findRawContainerComparisons([
      file(
        'packages/x/src/a.ts',
        [
          '  [DeviceType.Container]: HeroLookDefault,',
          '  type: DeviceType.Container,',
          '// d.type === DeviceType.Container is what this replaces',
          ' * `type !== DeviceType.Container`',
          'const f = (t) => DeviceType.Container => 1',
        ].join('\n'),
      ),
    ])
    expect(found).toEqual([])
  })

  it('allows the definitions and the container-creating providers', () => {
    const found = findRawContainerComparisons([
      file(
        'packages/types/src/device/device-grouping.ts',
        'return type === DeviceType.Container\n',
      ),
      file(
        'packages/addon-provider-gree/src/addon.ts',
        'if (type !== DeviceType.Container) return null\n',
      ),
    ])
    expect(found).toEqual([])
  })

  it('reports file, line and text', () => {
    const [f] = findRawContainerComparisons([
      file('server/backend/src/a.ts', 'const x = 1\nif (m.type === DeviceType.Container) y()\n'),
    ])
    expect(f).toEqual({
      file: 'server/backend/src/a.ts',
      line: 2,
      text: 'if (m.type === DeviceType.Container) y()',
    })
  })
})
