import type { BrowseOptions, MdnsHub, MdnsSocket } from '@dominevo/hub-discovery'
import { browseHubsMdns } from '@dominevo/hub-discovery'
import { describe, expect, it, vi } from 'vitest'
import type { HubSuggestionsResult } from '../role/hub-suggestions'
import {
  BROWSE_HUBS_CHANNEL,
  findHubSuggestions,
  registerHubSuggestionsHandler,
} from '../role/hub-suggestions'

const HUB_A = 'hub-0123456789abcdef'
const HUB_B = 'hub-fedcba9876543210'

type Browse = (options: BrowseOptions) => Promise<readonly MdnsHub[]>

function hub(overrides: Partial<MdnsHub> = {}): MdnsHub {
  return { url: 'https://192.168.1.9:4443', nodeId: 'hub', version: '1.2.3', ...overrides }
}

function deps(browse: Browse) {
  return { browse, log: vi.fn() }
}

describe('findHubSuggestions', () => {
  it('lists a found hub with its id, address and version', async () => {
    const result = await findHubSuggestions(deps(async () => [hub({ hubId: HUB_A })]))
    expect(result).toEqual({
      status: 'found',
      hubs: [{ url: 'https://192.168.1.9:4443', label: HUB_A, hubId: HUB_A, version: '1.2.3' }],
    })
  })

  it('falls back to the node id, then the host, for the label', async () => {
    const result = await findHubSuggestions(
      deps(async () => [
        hub({ url: 'https://10.0.0.1:4443', nodeId: 'living-room' }),
        hub({ url: 'https://10.0.0.2:4443', nodeId: null }),
      ]),
    )
    expect(result.status === 'found' && result.hubs.map((h) => h.label)).toEqual([
      'living-room',
      '10.0.0.2:4443',
    ])
  })

  it('lists a hub reached on two addresses once, by hubId', async () => {
    const result = await findHubSuggestions(
      deps(async () => [
        hub({ url: 'https://192.168.1.9:4443', hubId: HUB_A }),
        hub({ url: 'https://10.0.0.9:4443', hubId: HUB_A }),
        hub({ url: 'https://192.168.1.20:4443', hubId: HUB_B }),
      ]),
    )
    expect(result.status === 'found' && result.hubs.map((h) => h.hubId)).toEqual([HUB_A, HUB_B])
  })

  it('bounds the browse with a timeout it passes down', async () => {
    const browse = vi.fn<Browse>(async () => [])
    await findHubSuggestions({ browse, log: vi.fn(), timeoutMs: 1234 })
    expect(browse.mock.calls[0]?.[0].timeoutMs).toBe(1234)
  })

  it('says "none" for an empty network and logs it', async () => {
    const d = deps(async () => [])
    expect(await findHubSuggestions(d)).toEqual({ status: 'none' })
    expect(d.log).toHaveBeenCalledWith(expect.stringContaining('no hub'))
  })

  it('reports a multicast failure as an error, not as silence', async () => {
    const d = deps(async (o) => {
      o.onProblem?.('bind EADDRINUSE')
      return []
    })
    expect(await findHubSuggestions(d)).toEqual({ status: 'error', message: 'bind EADDRINUSE' })
    expect(d.log).toHaveBeenCalledWith(expect.stringContaining('bind EADDRINUSE'))
  })

  it('still lists hubs found despite a socket problem', async () => {
    const d = deps(async (o) => {
      o.onProblem?.('one interface failed')
      return [hub({ hubId: HUB_A })]
    })
    expect((await findHubSuggestions(d)).status).toBe('found')
  })

  it('turns a throwing browse into an error', async () => {
    const d = deps(async () => {
      throw new Error('boom')
    })
    expect(await findHubSuggestions(d)).toEqual({ status: 'error', message: 'boom' })
  })
})

describe('findHubSuggestions over the shared parser', () => {
  function socketWith(texts: readonly (readonly string[])[]): MdnsSocket {
    return {
      onResponse: (listener) => {
        texts.forEach((entries, i) => {
          const name = `h${i}._dominevo._tcp.local`
          listener({
            from: `192.168.1.${10 + i}`,
            records: [
              { kind: 'ptr', name: '_dominevo._tcp.local', target: name },
              { kind: 'srv', name, port: 4443, target: `h${i}.local` },
              { kind: 'txt', name, entries },
            ],
          })
        })
      },
      onError: () => undefined,
      query: () => undefined,
      destroy: () => undefined,
    }
  }

  it('shows role=hub only, and drops a forged hub id', async () => {
    const socket = socketWith([
      ['role=hub', `hubId=${HUB_A}`, 'url=https://192.168.1.9:4443', 'version=2.0.0'],
      ['role=agent', 'url=https://192.168.1.50:4443'],
      ['role=hub', 'hubId=not-a-hub-id', 'url=https://192.168.1.60:4443'],
    ])
    const result = await findHubSuggestions({
      log: vi.fn(),
      browse: (o) => browseHubsMdns({ ...o, timeoutMs: 1, createSocket: () => socket }),
    })
    expect(result.status === 'found' && result.hubs.map((h) => [h.url, h.hubId])).toEqual([
      ['https://192.168.1.9:4443', HUB_A],
      ['https://192.168.1.60:4443', null],
    ])
  })
})

describe('registerHubSuggestionsHandler', () => {
  function register(browse: Browse) {
    const handlers = new Map<string, () => Promise<HubSuggestionsResult>>()
    registerHubSuggestionsHandler(
      { handle: (channel, listener) => handlers.set(channel, listener) },
      { browse, log: vi.fn() },
    )
    return handlers.get(BROWSE_HUBS_CHANNEL)
  }

  it('answers on the browse channel', async () => {
    const handler = register(async () => [hub({ hubId: HUB_A })])
    expect((await handler?.())?.status).toBe('found')
  })

  it('joins a browse already running, then runs a fresh one for "Search again"', async () => {
    let release: (hubs: readonly MdnsHub[]) => void = () => undefined
    const browse = vi.fn<Browse>(
      () =>
        new Promise<readonly MdnsHub[]>((resolve) => {
          release = resolve
        }),
    )
    const handler = register(browse)
    const first = handler?.()
    const second = handler?.()
    expect(browse).toHaveBeenCalledTimes(1)
    release([])
    await Promise.all([first, second])
    const third = handler?.()
    expect(browse).toHaveBeenCalledTimes(2)
    release([])
    await third
  })
})
