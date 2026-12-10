import { describe, expect, it } from 'vitest'
import { ALLOWED, findSlotReaders } from '../check-no-hardware-slot-readers.js'

function file(rel: string, content: string): { rel: string; content: string } {
  return { rel, content }
}

describe('check-no-hardware-slot-readers', () => {
  it('refuses a slot read outside the compat boundary', () => {
    const found = findSlotReaders([
      file('packages/x/src/a.ts', 'const t = hw.gpu?.type\nconst n = hardware.value.nvidia\n'),
      file('packages/x/src/b.ts', 'return env.hardware?.coral != null\n'),
    ])
    expect(found.map((f) => `${f.file}:${f.line}`)).toEqual([
      'packages/x/src/a.ts:1',
      'packages/x/src/a.ts:2',
      'packages/x/src/b.ts:1',
    ])
  })

  it('refuses the receiver inference, short receivers and destructures', () => {
    const found = findSlotReaders([
      file('packages/x/src/d.ts', 'if (inference.coral) push()\n'),
      file('packages/x/src/e.ts', 'const t = h.gpu?.type\n'),
      file('packages/x/src/f.ts', 'const { gpu, npu } = hw\n'),
      file('packages/x/src/g.ts', 'function f({ nvidia }: HardwareInfo) {}\n'),
    ])
    expect(found.map((f) => f.file)).toEqual([
      'packages/x/src/d.ts',
      'packages/x/src/e.ts',
      'packages/x/src/f.ts',
      'packages/x/src/g.ts',
    ])
  })

  it('does not mistake unrelated receivers for a hardware report', () => {
    expect(
      findSlotReaders([
        file(
          'packages/x/src/h.ts',
          [
            'gpuPercent: s.gpu?.utilization',
            'const { gpu } = request',
            'const n = classTable.coral',
            'const g = inv.gpus.length',
            'const t = spec.gpu',
          ].join('\n'),
        ),
      ]),
    ).toEqual([])
  })

  it('accepts the compat adapter, the producers and the schema', () => {
    const read = 'const g = hw.gpu\n'
    for (const rel of ALLOWED) expect(findSlotReaders([file(rel, read)])).toEqual([])
  })

  it('accepts questions asked of the units, declarations and prose', () => {
    expect(
      findSlotReaders([
        file(
          'packages/x/src/c.ts',
          [
            'const units = unitsOfSlots(hw)',
            'const gpu = integratedGpuOfUnits(units)',
            '  readonly gpu: { readonly type: string } | null',
            '// hw.gpu is the legacy slot',
            ' * reads hardware.nvidia no more',
            'const spec = { gpu: request.gpuType }',
          ].join('\n'),
        ),
      ]),
    ).toEqual([])
  })
})
