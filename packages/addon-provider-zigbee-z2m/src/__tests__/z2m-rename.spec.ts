import { describe, expect, it, vi } from 'vitest'
import { syncFriendlyName, z2mNameWrite, type Z2mNameWriteInput } from '../z2m-rename.js'

const base: Z2mNameWriteInput = {
  currentName: 'old',
  userNamed: false,
  previousFriendlyName: 'old',
  newFriendlyName: 'new',
  stableId: 'provider-zigbee-z2m:z2m-1:0x1',
}

describe('z2mNameWrite', () => {
  const cases: Array<[string, Partial<Z2mNameWriteInput>, string]> = [
    ['already the new name', { currentName: 'new', userNamed: true }, 'keep'],
    ['operator named', { currentName: 'Kitchen door', userNamed: true }, 'keep'],
    ['system named, any current name', { currentName: 'whatever', userNamed: false }, 'rename'],
    ['legacy, still the previous friendly name', { userNamed: undefined }, 'rename'],
    [
      'legacy, still the stable id placeholder',
      { currentName: base.stableId, userNamed: undefined },
      'rename',
    ],
    ['legacy, renamed by the operator', { currentName: 'Kitchen', userNamed: undefined }, 'keep'],
    [
      'legacy, no stored base, a name that is not the placeholder',
      { userNamed: undefined, previousFriendlyName: null },
      'keep',
    ],
    [
      'legacy, no stored base, the placeholder',
      {
        currentName: base.stableId,
        userNamed: undefined,
        previousFriendlyName: null,
      },
      'rename',
    ],
  ]
  it.each(cases)('%s', (_label, patch, kind) => {
    const out = z2mNameWrite({ ...base, ...patch })
    expect(out.kind).toBe(kind)
    if (out.kind === 'rename') expect(out.name).toBe('new')
  })
})

describe('syncFriendlyName', () => {
  function run(stored: string | null, meta: { name: string; userNamed?: boolean }) {
    const setName = vi.fn(async () => ({}))
    const info = vi.fn()
    const result = syncFriendlyName({
      deviceId: 7,
      stableId: base.stableId,
      stored,
      current: 'new',
      manager: { loadMeta: async () => meta, setName },
      logger: { info },
    })
    return { setName, info, result }
  }

  it('renames with stampUserNamed false and returns the base to store', async () => {
    const t = run('old', { name: 'old', userNamed: false })
    expect(await t.result).toBe('new')
    expect(t.setName).toHaveBeenCalledWith({
      deviceId: 7,
      name: 'new',
      stampUserNamed: false,
    })
  })

  it('keeps an operator name, logs it, and still returns the base', async () => {
    const t = run('old', { name: 'Kitchen', userNamed: true })
    expect(await t.result).toBe('new')
    expect(t.setName).not.toHaveBeenCalled()
    expect(t.info).toHaveBeenCalledOnce()
  })

  it('does nothing when the stored name is current', async () => {
    const t = run('new', { name: 'x', userNamed: false })
    expect(await t.result).toBeNull()
    expect(t.setName).not.toHaveBeenCalled()
  })
})
