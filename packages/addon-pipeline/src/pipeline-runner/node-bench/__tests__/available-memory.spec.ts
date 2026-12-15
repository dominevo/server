import { describe, expect, it } from 'vitest'
import {
  type AvailableMemoryDeps,
  createRamProbe,
  judgeRamFree,
  measureAvailableRamPct,
  parseMeminfoAvailableBytes,
  parseVmStatAvailableBytes,
} from '../available-memory.js'
import { createRamAdmission } from '../node-bench-wiring.js'
import { type DecodeStreamWindow, evaluateDecodeStep } from '../decode-bench-driver.js'

// A 16 GB Apple Silicon Mac: os.freemem() sees only "Pages free" (~1.3 GB, 8%).
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               79670.
Pages active:                            626174.
Pages inactive:                          582731.
Pages speculative:                        45009.
Pages throttled:                              0.
Pages wired down:                        318442.
Pages purgeable:                           3429.
"Translation faults":               51273289465.
`
const PAGES = 79670 + 582731 + 45009
const TOTAL = 16 * 1024 ** 3

function deps(over: Partial<AvailableMemoryDeps>): AvailableMemoryDeps {
  return {
    platform: 'darwin',
    totalBytes: TOTAL,
    freeBytes: () => 79670 * 16384,
    vmStat: async () => VM_STAT,
    meminfo: async () => '',
    ...over,
  }
}

describe('available memory', () => {
  it('sums free + inactive + speculative pages (purgeable is already inside them) of a vm_stat sample', () => {
    expect(parseVmStatAvailableBytes(VM_STAT)).toBe(PAGES * 16384)
  })

  it('is null when a counter or the page size is missing', () => {
    expect(parseVmStatAvailableBytes('nothing')).toBeNull()
    expect(parseVmStatAvailableBytes(VM_STAT.replace(/Pages inactive.*\n/, ''))).toBeNull()
  })

  it('reads MemAvailable in kB', () => {
    expect(parseMeminfoAvailableBytes('MemTotal: 100 kB\nMemAvailable:    2048 kB\n')).toBe(
      2048 * 1024,
    )
    expect(parseMeminfoAvailableBytes('MemTotal: 100 kB\n')).toBeNull()
  })

  it('darwin reads ~66% available where os.freemem() reads ~8%', async () => {
    const pct = await measureAvailableRamPct(deps({}))
    expect(pct).toBeGreaterThan(60)
    expect((79670 * 16384) / TOTAL).toBeLessThan(0.1)
  })

  it('a failed measurement is null, never 0', async () => {
    expect(
      await measureAvailableRamPct(
        deps({
          vmStat: async () => {
            throw new Error('timeout')
          },
        }),
      ),
    ).toBeNull()
    expect(await measureAvailableRamPct(deps({ vmStat: async () => 'garbage' }))).toBeNull()
    expect(
      await measureAvailableRamPct(deps({ platform: 'linux', meminfo: async () => '' })),
    ).toBeNull()
  })

  it('other platforms fall back to os.freemem()', async () => {
    expect(
      await measureAvailableRamPct(deps({ platform: 'win32', freeBytes: () => TOTAL / 2 })),
    ).toBe(50)
  })

  it('the probe serves the warmed figure and null before it', async () => {
    const probe = createRamProbe(async () => 42)
    expect(probe.freePct()).toBeNull()
    await probe.warm()
    expect(probe.freePct()).toBe(42)
  })
})

describe('the free-RAM gate with an unmeasured figure', () => {
  it('judgeRamFree: low fails, unmeasured does not fail but says why', () => {
    expect(judgeRamFree(7, 15)).toEqual({
      fail: true,
      reason: 'ram free 7% < 15%',
    })
    expect(judgeRamFree(40, 15)).toEqual({ fail: false, reason: null })
    const unknown = judgeRamFree(null, 15)
    expect(unknown.fail).toBe(false)
    expect(unknown.reason).toMatch(/could not be measured/)
  })

  it('the decode step does not fail on null RAM', () => {
    const base = {
      load: 1,
      profile: { fps: 15, width: 1920, height: 1080, codec: 'h264' as const },
      windows: [] satisfies readonly DecodeStreamWindow[],
      windowSec: 10,
      stalls: 0,
    }
    const failing = evaluateDecodeStep({
      ...base,
      system: { cpuPct: 10, ramFreePct: 7 },
    })
    expect(failing.failReasons.join(';')).toMatch(/ram free 7%/)
    const unknown = evaluateDecodeStep({
      ...base,
      system: { cpuPct: 10, ramFreePct: null },
    })
    expect(unknown.failReasons.join(';')).not.toMatch(/ram/)
    expect(unknown.ramFreePct).toBeNull()
  })

  it('admission: refuses low, admits on null and logs once per transition', () => {
    let value: number | null = null
    const logged: string[] = []
    const admit = createRamAdmission(
      () => value,
      (r) => logged.push(r),
    )
    expect(admit()).toBeNull()
    expect(admit()).toBeNull()
    expect(logged).toHaveLength(1)
    value = 9
    expect(admit()).toBe('ram free 9% < 15%')
    value = null
    expect(admit()).toBeNull()
    expect(logged).toHaveLength(2)
  })
})
