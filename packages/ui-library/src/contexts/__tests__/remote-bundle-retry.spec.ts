/** A remote whose code failed to load, asked for again: the real federation runtime, a fake hub. */
import { init, registerPlugins } from '@module-federation/runtime'
import { beforeEach, expect, it } from 'vitest'
import { loadRemoteBundle } from '../widget-registry'

const hub = { up: true, asked: [] as string[] }
/** A browser never fetches an address again once its module failed to load. */
const failedForGood = new Set<string>()
const Clock = () => null

init({ name: 'spec_host', remotes: [] })
registerPlugins([
  {
    name: 'fake-hub',
    async loadEntry({ remoteInfo: { entry } }) {
      if (failedForGood.has(entry)) throw new Error('failed before')
      hub.asked.push(new URL(entry).pathname + new URL(entry).search)
      if (!hub.up) {
        failedForGood.add(entry)
        throw new Error('no answer')
      }
      return { init: () => undefined, get: () => async () => ({ default: { clock: Clock } }) }
    },
  },
])

beforeEach(() => {
  hub.up = true
  hub.asked = []
})

const load = (remote: string, url: string) => loadRemoteBundle(remote, './widgets', url)

it('is loaded by the next try once the hub is back, under a path the browser has not seen', async () => {
  const url = '/api/addon-widgets/demo/v0123456789ab/remoteEntry.js'
  hub.up = false
  await expect(load('demo_a', url)).rejects.toThrow()
  await expect(load('demo_a', url)).rejects.toThrow()
  hub.up = true
  await expect(load('demo_a', url)).resolves.toEqual({ clock: Clock })
  expect(hub.asked).toHaveLength(3)
  expect(new Set(hub.asked).size).toBe(3)
  // The hub serves any version made of hex digits; what the entry imports is beside it.
  for (const path of hub.asked) {
    expect(path).toMatch(/^\/api\/addon-widgets\/demo\/v[0-9a-f]{6,}\/remoteEntry\.js$/)
  }
})

it('tries another address also when the path has no version', async () => {
  const url = '/api/addon-widgets/demo/remoteEntry.js'
  hub.up = false
  await expect(load('demo_b', url)).rejects.toThrow()
  hub.up = true
  await expect(load('demo_b', url)).resolves.toEqual({ clock: Clock })
  expect(hub.asked).toEqual([url, `${url}?retry=1`])
})

it('is asked for once, as the hub named it, when nothing goes wrong', async () => {
  const url = '/api/addon-widgets/steady/v0123456789ab/remoteEntry.js'
  await load('demo_c', url)
  await load('demo_c', url)
  expect(hub.asked).toEqual([url])
})
