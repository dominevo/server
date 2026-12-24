import { describe, expect, it, vi } from 'vitest'
import {
  createUsableMemoryReader,
  readUsableMemory,
  usableMemoryLogMeta,
  type UsableMemoryDeps,
} from '../usable-memory.js'

const MB = 1024 * 1024
const GB = 1024 * MB
const MACHINE = 27_859 * MB

class ReadFailure extends Error {}

/** A fake /proc + /sys: a listed path answers, `ReadFailure` throws, anything else is absent. */
function linux(
  files: Readonly<Record<string, string | ReadFailure>>,
  constrained: (() => number) | null = () => 0,
): UsableMemoryDeps {
  return {
    platform: 'linux',
    totalBytes: () => MACHINE,
    constrainedBytes: constrained,
    readFile: (path) => {
      const hit = files[path]
      if (hit === undefined) return null
      if (hit instanceof ReadFailure) throw hit
      return hit
    },
  }
}

describe('readUsableMemory — the smaller of the machine and the container limit', () => {
  it('a container limited to 11 GB on a 27 GB machine may use 11 GB, and the limit decided', () => {
    const memory = readUsableMemory(
      linux({
        '/proc/self/cgroup': '0::/\n',
        '/sys/fs/cgroup/memory.max': `${11 * GB}\n`,
      }),
    )
    expect(memory).toEqual({
      usableBytes: 11 * GB,
      totalBytes: MACHINE,
      limitBytes: 11 * GB,
      limitState: 'limited',
      decidedBy: 'container-limit',
      unknownReason: null,
    })
  })

  it('a limit larger than the machine does not decide: the machine total does', () => {
    const memory = readUsableMemory(
      linux({
        '/proc/self/cgroup': '0::/\n',
        '/sys/fs/cgroup/memory.max': `${64 * GB}\n`,
      }),
    )
    expect(memory.usableBytes).toBe(MACHINE)
    expect(memory.limitBytes).toBe(64 * GB)
    expect(memory.limitState).toBe('limited')
    expect(memory.decidedBy).toBe('machine-total')
  })

  it('nested cgroup v2: the tightest limit on the way up to the root wins', () => {
    const memory = readUsableMemory(
      linux({
        '/proc/self/cgroup': '0::/outer/inner\n',
        '/sys/fs/cgroup/outer/inner/memory.max': 'max\n',
        '/sys/fs/cgroup/outer/memory.max': `${12 * GB}\n`,
      }),
    )
    expect(memory.limitBytes).toBe(12 * GB)
    expect(memory.decidedBy).toBe('container-limit')
  })

  it('"max" everywhere is no limit, not an unknown one', () => {
    const memory = readUsableMemory(
      linux(
        {
          '/proc/self/cgroup': '0::/user.slice/session.scope\n',
          '/sys/fs/cgroup/user.slice/session.scope/memory.max': 'max\n',
          '/sys/fs/cgroup/user.slice/memory.max': 'max\n',
        },
        // What the runtime answers for "a mechanism exists, nothing is set".
        () => 2 ** 64,
      ),
    )
    expect(memory).toEqual({
      usableBytes: MACHINE,
      totalBytes: MACHINE,
      limitBytes: null,
      limitState: 'none',
      decidedBy: 'machine-total',
      unknownReason: null,
    })
  })

  it('cgroup v1: the memory controller line is followed, and its "unlimited" sentinel is no limit', () => {
    const limited = readUsableMemory(
      linux({
        '/proc/self/cgroup': '12:pids:/docker/abc\n7:cpu,memory:/docker/abc\n',
        '/sys/fs/cgroup/memory/memory.limit_in_bytes': `${8 * GB}\n`,
      }),
    )
    expect(limited.limitBytes).toBe(8 * GB)
    const unlimited = readUsableMemory(
      linux({
        '/proc/self/cgroup': '7:memory:/\n',
        '/sys/fs/cgroup/memory/memory.limit_in_bytes': '9223372036854771712\n',
      }),
    )
    expect(unlimited.limitState).toBe('none')
    expect(unlimited.usableBytes).toBe(MACHINE)
  })

  it('a path that climbs out of the cgroup root is clamped: nothing outside the root is read', () => {
    const seen: string[] = []
    const deps = linux({ '/proc/self/cgroup': '0::/../../etc\n' })
    readUsableMemory({
      ...deps,
      readFile: (path) => {
        seen.push(path)
        return deps.readFile(path)
      },
    })
    expect(seen.filter((p) => p !== '/proc/self/cgroup')).toEqual([
      '/sys/fs/cgroup/etc/memory.max',
      '/sys/fs/cgroup/memory.max',
    ])
  })

  it('the runtime figure is used when the files show nothing, and the smaller of the two wins', () => {
    const fromRuntime = readUsableMemory(linux({ '/proc/self/cgroup': '0::/\n' }, () => 6 * GB))
    expect(fromRuntime.limitBytes).toBe(6 * GB)
    const both = readUsableMemory(
      linux(
        { '/proc/self/cgroup': '0::/\n', '/sys/fs/cgroup/memory.max': `${11 * GB}\n` },
        () => 9 * GB,
      ),
    )
    expect(both.limitBytes).toBe(9 * GB)
  })

  it('an unreadable limit is UNKNOWN and falls back to the total — never 0', () => {
    const memory = readUsableMemory(
      linux({
        '/proc/self/cgroup': '0::/\n',
        '/sys/fs/cgroup/memory.max': new ReadFailure('EACCES: permission denied'),
      }),
    )
    expect(memory.limitState).toBe('unknown')
    expect(memory.limitBytes).toBeNull()
    expect(memory.usableBytes).toBe(MACHINE)
    expect(memory.decidedBy).toBe('machine-total')
    expect(memory.unknownReason).toContain('/sys/fs/cgroup/memory.max')
    expect(memory.unknownReason).toContain('EACCES')
  })

  it('a limit file that holds no number, or a zero, is unknown — a zero limit is never believed', () => {
    for (const text of ['garbage\n', '0\n', '']) {
      const memory = readUsableMemory(
        linux({ '/proc/self/cgroup': '0::/\n', '/sys/fs/cgroup/memory.max': text }),
      )
      expect(memory.limitState, JSON.stringify(text)).toBe('unknown')
      expect(memory.usableBytes, JSON.stringify(text)).toBe(MACHINE)
    }
  })

  it('a runtime call that throws is unknown too', () => {
    const memory = readUsableMemory(
      linux({ '/proc/self/cgroup': '0::/\n' }, () => {
        throw new Error('boom')
      }),
    )
    expect(memory.limitState).toBe('unknown')
    expect(memory.usableBytes).toBe(MACHINE)
  })

  it('a desktop OS reads no cgroup file: 0 from the runtime is "no limit", a missing call too', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      for (const constrainedBytes of [() => 0, null]) {
        const readFile = vi.fn(() => null)
        const memory = readUsableMemory({
          platform,
          totalBytes: () => 16 * GB,
          constrainedBytes,
          readFile,
        })
        expect(readFile).not.toHaveBeenCalled()
        expect(memory.limitState).toBe('none')
        expect(memory.usableBytes).toBe(16 * GB)
      }
    }
  })

  it('a Linux runtime without the call and without /proc/self/cgroup still reads the root files', () => {
    const memory = readUsableMemory(
      linux({ '/sys/fs/cgroup/memory/memory.limit_in_bytes': `${4 * GB}\n` }, null),
    )
    expect(memory.limitBytes).toBe(4 * GB)
  })
})

describe('usableMemoryLogMeta — both numbers and which one decided', () => {
  it('names the total, the limit, the usable figure and the decider', () => {
    const memory = readUsableMemory(
      linux({ '/proc/self/cgroup': '0::/\n', '/sys/fs/cgroup/memory.max': `${11 * GB}\n` }),
    )
    expect(usableMemoryLogMeta(memory)).toEqual({
      totalMemMb: 27_859,
      memoryLimitMb: 11_264,
      memoryLimit: 'limited',
      usableMemMb: 11_264,
      memoryDecidedBy: 'container-limit',
    })
  })

  it('no limit reads as null, not as 0', () => {
    const memory = readUsableMemory(linux({ '/proc/self/cgroup': '0::/\n' }))
    expect(usableMemoryLogMeta(memory).memoryLimitMb).toBeNull()
    expect(usableMemoryLogMeta(memory).memoryLimit).toBe('none')
  })
})

describe('createUsableMemoryReader — an unknown limit is said once', () => {
  it('warns on the first unknown read only, and keeps reading fresh values', () => {
    const warn = vi.fn()
    let text: string | ReadFailure = new ReadFailure('EIO')
    const read = createUsableMemoryReader({
      warn,
      read: () =>
        readUsableMemory(
          linux({ '/proc/self/cgroup': '0::/\n', '/sys/fs/cgroup/memory.max': text }),
        ),
    })
    expect(read().limitState).toBe('unknown')
    expect(read().limitState).toBe('unknown')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toMatchObject({
      meta: { totalMemMb: 27_859, memoryLimit: 'unknown', memoryDecidedBy: 'machine-total' },
    })
    // A limit changed on a running container is seen at the next read.
    text = `${11 * GB}\n`
    expect(read().usableBytes).toBe(11 * GB)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('a readable limit, or none, warns nothing', () => {
    const warn = vi.fn()
    const read = createUsableMemoryReader({
      warn,
      read: () => readUsableMemory(linux({ '/proc/self/cgroup': '0::/\n' })),
    })
    read()
    expect(warn).not.toHaveBeenCalled()
  })
})
