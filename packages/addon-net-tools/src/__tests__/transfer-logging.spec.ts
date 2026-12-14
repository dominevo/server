import type { IScopedLogger, LogExtras } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { HOSTS, settled, startedId } from './transfer-driver.js'
import { transferWorld, type World } from './transfer-world.js'

interface Line {
  readonly level: 'info' | 'warn' | 'error'
  readonly message: string
  readonly extras: LogExtras | undefined
}

function capture(): { logger: IScopedLogger; lines: Line[] } {
  const lines: Line[] = []
  const logger: IScopedLogger = {
    debug: () => {},
    info: (message, extras) => void lines.push({ level: 'info', message, extras }),
    warn: (message, extras) => void lines.push({ level: 'warn', message, extras }),
    error: (message, extras) => void lines.push({ level: 'error', message, extras }),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

let world: World | null = null
afterEach(async () => {
  await world?.close()
  world = null
})
const need = (): World => {
  if (world === null) throw new Error('no world')
  return world
}

describe('what a transfer says about itself', () => {
  it('every line names the destination host and the job, one line per terminal item state', async () => {
    const { logger, lines } = capture()
    world = await transferWorld(HOSTS, { logger })
    need().host('hub-b').fs.put('/data/out/taken.txt', 'old')
    const src = need().host('hub-a').fs
    src.put('/data/ok.txt', 'ok')
    src.put('/data/taken.txt', 'new')
    src.put('/data/bad.bin', Buffer.alloc(100_000, 1))
    need().cutAfter.bytes = 10_000
    need().cutAfter.always = true
    const id = await startedId(
      need(),
      'copy',
      [
        { name: 'hub-a', path: '/ok.txt' },
        { name: 'hub-a', path: '/taken.txt' },
        { name: 'hub-a', path: '/bad.bin' },
      ],
      { name: 'hub-b', path: '/out' },
      'skip',
    )
    await settled(need(), id)

    const dest = need().host('hub-b')
    const mine = lines.filter((line) => line.message.startsWith('net-transfer:'))
    expect(mine.length).toBeGreaterThan(0)
    for (const line of mine) {
      expect(line.extras?.tags).toMatchObject({ hostId: dest.hostId })
      expect(line.extras?.meta).toMatchObject({ jobId: id })
    }
    const said = (text: string) => mine.filter((line) => line.message.includes(text))
    expect(said('item done')).toHaveLength(1)
    expect(said('item skipped')).toHaveLength(1)
    expect(said('item failed')).toHaveLength(1)
    expect(said('item failed')[0]?.level).toBe('warn')
    expect(said('item failed')[0]?.extras?.meta).toMatchObject({
      srcHostId: need().host('hub-a').hostId,
      reason: 'stream-cut',
    })
    expect(said('transfer finished')).toHaveLength(1)
  })

  it('a job that holds no file to copy warns instead of finishing silently', async () => {
    const { logger, lines } = capture()
    world = await transferWorld(HOSTS, { logger })
    need().host('hub-a').fs.mkdirs('/data/hollow/inner')
    need().host('hub-b').fs.mkdirs('/data/out')
    const id = await startedId(need(), 'copy', [{ name: 'hub-a', path: '/hollow' }], {
      name: 'hub-b',
      path: '/out',
    })
    await settled(need(), id)
    const warned = lines.filter(
      (line) => line.level === 'warn' && line.message.includes('holds no file'),
    )
    expect(warned).toHaveLength(1)
  })

  it('never writes a sign-in, a password or a ticket into a line', async () => {
    const { logger, lines } = capture()
    world = await transferWorld(HOSTS, { logger })
    need().host('hub-b').fs.mkdirs('/data/out')
    need().host('hub-a').fs.put('/data/a.txt', 'a')
    const id = await startedId(need(), 'copy', [{ name: 'hub-a', path: '/a.txt' }], {
      name: 'hub-b',
      path: '/out',
    })
    await settled(need(), id)
    const text = JSON.stringify(lines)
    expect(text).not.toContain('world-secret')
    expect(text).not.toMatch(/ticket|signIn|password/i)
  })
})
