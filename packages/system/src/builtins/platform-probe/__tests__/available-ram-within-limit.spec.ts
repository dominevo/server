import { readUsableMemory, type UsableMemory } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import { availableRamWithinLimitMb } from '../available-ram-within-limit.js'

const MB = 1024 * 1024

function machine(totalMb: number, limit: string): UsableMemory {
  return readUsableMemory({
    platform: 'linux',
    totalBytes: () => totalMb * MB,
    constrainedBytes: () => 0,
    readFile: (path) => {
      if (path === '/proc/self/cgroup') return '0::/\n'
      return path === '/sys/fs/cgroup/memory.max' ? limit : null
    },
  })
}

describe('availableRamWithinLimitMb — available RAM never exceeds what the process may use', () => {
  it('the machine has 20 GB available but the container is limited to 11 GB: 11 GB', () => {
    expect(availableRamWithinLimitMb(20_480, machine(27_859, `${11_264 * MB}`))).toBe(11_264)
  })

  it('a measurement under the limit is kept as measured', () => {
    expect(availableRamWithinLimitMb(3_000, machine(27_859, `${11_264 * MB}`))).toBe(3_000)
  })

  it('no limit, or an unreadable one, keeps the measurement', () => {
    expect(availableRamWithinLimitMb(20_480, machine(27_859, 'max'))).toBe(20_480)
    expect(availableRamWithinLimitMb(20_480, machine(27_859, 'garbage'))).toBe(20_480)
  })
})
