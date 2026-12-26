import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createPirateWeatherSource, type WeatherAccount } from '../forecast-source.js'

const KEY = 'invented-key-of-this-spec'
const POSITION = { latitude: 48.85837, longitude: 2.294481, timeZone: 'Europe/Paris' }
const ACCOUNT: WeatherAccount = {
  id: 'pw-1',
  name: 'My account',
  apiKey: KEY,
  enabled: true,
  secrets: 'resolved',
}
const EMPTY = { timezone: 'Europe/Paris', hourly: { data: [] }, daily: { data: [] } }

function rig(account: WeatherAccount, reply: () => Promise<Response>) {
  const lines: string[] = []
  const calls: { url: string; headers: Headers }[] = []
  const line = (message: string, extra?: unknown): void => {
    lines.push(`${message} ${JSON.stringify(extra ?? {})}`)
  }
  const logger: IScopedLogger = {
    debug: line,
    info: line,
    warn: line,
    error: line,
    child: () => logger,
    withTags: () => logger,
  }
  const source = createPirateWeatherSource({
    accounts: () => Promise.resolve([account]),
    account: (id) => Promise.resolve(id === account.id ? account : null),
    fetchFn: (input, init) => {
      calls.push({ url: String(input), headers: new Headers(init?.headers) })
      return reply()
    },
    logger,
    now: () => 1_000,
  })
  const ask = (sourceId = account.id) => source.getForecast({ sourceId, position: POSITION })
  return { source, ask, calls, lines }
}

describe('the request', () => {
  it('carries the key in a header, never in the URL, and a rounded position', async () => {
    const { ask, calls } = rig(ACCOUNT, () =>
      Promise.resolve(Response.json(EMPTY, { headers: { 'cache-control': 'max-age=900' } })),
    )
    expect(await ask()).toMatchObject({ ok: true, expiresAtMs: 901_000 })
    const [call] = calls
    expect(call?.headers.get('apikey')).toBe(KEY)
    expect(call?.url).not.toContain(KEY)
    expect(call?.url).toMatch(
      /^https:\/\/api\.pirateweather\.net\/forecast\/[a-z]+\/48\.86,2\.29\?/,
    )
    expect(call?.url).toContain('units=si')
  })

  it('a failure and a strange icon leave no key and no position in a line or an answer', async () => {
    const replies = [
      () => Promise.reject(new Error(`cannot reach /forecast/${KEY}/48.86,2.29`)),
      () => Promise.resolve(new Response(`bad key ${KEY}`, { status: 401 })),
      () =>
        Promise.resolve(
          Response.json({
            ...EMPTY,
            hourly: {
              data: [
                { time: 1, icon: 'frogs' },
                { time: 2, icon: 'frogs' },
              ],
            },
          }),
        ),
    ]
    const seen: string[] = []
    for (const reply of replies) {
      const { ask, lines } = rig(ACCOUNT, reply)
      seen.push(JSON.stringify(await ask()), ...lines)
    }
    expect(seen.slice(0, 2)).toEqual([
      '{"ok":false,"reason":"unreachable"}',
      '{"ok":false,"reason":"key-refused"}',
    ])
    expect(seen.filter((line) => line.includes('"icon"'))).toHaveLength(1)
    expect(seen.join('\n')).not.toMatch(new RegExp(`${KEY}|48\\.8`))
  })
})

describe('an account that cannot be used', () => {
  it.each([
    ['disabled', { enabled: false }],
    ['key-missing', { apiKey: '' }],
    ['key-unavailable', { apiKey: '', secrets: 'unavailable' }],
  ] as const)('is listed as %s and asks nothing', async (blocked, over) => {
    const { source, ask, calls } = rig({ ...ACCOUNT, ...over }, () =>
      Promise.resolve(Response.json(EMPTY)),
    )
    expect((await source.listSources())[0]).toMatchObject({
      id: 'pw-1',
      instanceId: 'pw-1',
      name: 'My account',
      blocked,
    })
    expect(await ask()).toEqual({ ok: false, reason: 'not-usable' })
    expect(await ask('pw-gone')).toEqual({ ok: false, reason: 'source-missing' })
    expect(calls).toHaveLength(0)
  })
})
