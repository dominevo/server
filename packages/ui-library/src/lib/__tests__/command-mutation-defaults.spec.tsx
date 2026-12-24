/**
 * A command started while React Query is "offline" must reach the SDK at once
 * and never be replayed on return. Real QueryClient, real onlineManager.
 */
import { MutationObserver, onlineManager, QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_MUTATION_DEFAULTS } from '../command-mutation-defaults'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  onlineManager.setOnline(true)
})

function mountedClient(client: QueryClient): QueryClient {
  client.mount()
  cleanups.push(() => client.unmount())
  return client
}

describe('COMMAND_MUTATION_DEFAULTS', () => {
  it('a command started offline fails then, and does not run when the hub returns', async () => {
    const client = mountedClient(
      new QueryClient({ defaultOptions: { mutations: COMMAND_MUTATION_DEFAULTS } }),
    )
    const unlock = vi.fn(() => Promise.reject(new Error('not connected')))
    const command = new MutationObserver(client, { mutationFn: unlock })

    onlineManager.setOnline(false)
    // Observed through state: without the defaults this promise never settles.
    command.mutate().catch(() => undefined)
    await vi.waitFor(() => expect(command.getCurrentResult().status).toBe('error'))
    expect(command.getCurrentResult().isPaused).toBe(false)
    expect(unlock).toHaveBeenCalledTimes(1)

    onlineManager.setOnline(true)
    await client.resumePausedMutations()
    expect(unlock).toHaveBeenCalledTimes(1)
  })
})
