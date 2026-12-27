import type { IEventBus, SystemEvent } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { UpdateAvailabilityEmitter } from '../update-availability-emitter.js'

/** The bus as a listener of the NEWS hears it: `update.snapshot` is state and announces nothing. */
function busOf(emit: (event: SystemEvent) => void): IEventBus {
  return {
    emit: (event: SystemEvent) => {
      if (event.category !== 'update.snapshot') emit(event)
    },
  } as unknown as IEventBus
}

describe('UpdateAvailabilityEmitter', () => {
  it('deduplicates repeated snapshots and emits again for a new version pair', () => {
    const emit = vi.fn<(event: SystemEvent) => void>()
    const bus = busOf(emit)
    const updates = new UpdateAvailabilityEmitter(bus, { type: 'core', id: 'updates' })
    const first = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-pipeline',
      currentVersion: '1.2.3',
      latestVersion: '1.2.4',
    }

    updates.publishSnapshot('addon', [first])
    updates.publishSnapshot('addon', [first])
    updates.publishSnapshot('addon', [{ ...first, latestVersion: '1.2.5' }])

    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit.mock.calls[0]![0]).toMatchObject({
      category: 'update.available',
      data: { ...first, nodeId: 'hub' },
    })
    expect(emit.mock.calls[1]![0].data).toMatchObject({ latestVersion: '1.2.5' })
  })

  it('emits ONE addon event with the full list when any latest version changes', () => {
    const emit = vi.fn<(event: SystemEvent) => void>()
    const updates = new UpdateAvailabilityEmitter(busOf(emit), { type: 'core', id: 'updates' })
    const pipeline = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-pipeline',
      currentVersion: '1.2.3',
      latestVersion: '1.2.4',
    }
    const reolink = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-provider-reolink',
      currentVersion: '1.0.0',
      latestVersion: '1.0.1',
    }

    updates.publishSnapshot('addon', [pipeline, reolink])
    updates.publishSnapshot('addon', [pipeline, reolink])
    updates.publishSnapshot('addon', [pipeline, { ...reolink, latestVersion: '1.0.2' }])

    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit.mock.calls[0]![0].data).toMatchObject({
      target: 'addon',
      packages: [
        {
          packageName: pipeline.packageName,
          currentVersion: pipeline.currentVersion,
          latestVersion: pipeline.latestVersion,
        },
        {
          packageName: reolink.packageName,
          currentVersion: reolink.currentVersion,
          latestVersion: reolink.latestVersion,
        },
      ],
    })
    expect(emit.mock.calls[1]![0].data).toMatchObject({
      packages: [
        {
          packageName: pipeline.packageName,
          currentVersion: pipeline.currentVersion,
          latestVersion: pipeline.latestVersion,
        },
        {
          packageName: reolink.packageName,
          currentVersion: reolink.currentVersion,
          latestVersion: '1.0.2',
        },
      ],
    })
  })

  it('does not re-emit the addon list when only a current version drops off after an install', () => {
    const emit = vi.fn<(event: SystemEvent) => void>()
    const updates = new UpdateAvailabilityEmitter(busOf(emit), { type: 'core', id: 'updates' })
    const pipeline = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-pipeline',
      currentVersion: '1.2.3',
      latestVersion: '1.2.4',
    }
    const reolink = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-provider-reolink',
      currentVersion: '1.0.0',
      latestVersion: '1.0.1',
    }

    updates.publishSnapshot('addon', [pipeline, reolink])
    updates.publishSnapshot('addon', [reolink])

    expect(emit).toHaveBeenCalledTimes(1)
  })

  it('announces ONE node per event — a node sweep never re-lists another node', () => {
    // The bug this pins, from the hub's own log on 2026-08-19: one 6-hourly
    // sweep sent THREE "aggiornamenti addon disponibili" pushes to the phone,
    // each carrying the union of hub + MacMiniAgent + agent-a, because
    // every scope's change re-emitted the WHOLE held map. Three notifications
    // that looked identical and named no node.
    const emit = vi.fn<(event: SystemEvent) => void>()
    const updates = new UpdateAvailabilityEmitter(busOf(emit), { type: 'core', id: 'updates' })
    const hub = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-pipeline',
      currentVersion: '1.0.0',
      latestVersion: '1.1.0',
    }
    const agent = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-ai',
      currentVersion: '0.4.8',
      latestVersion: '0.4.13',
      nodeId: 'agent-a',
    }

    updates.publishSnapshot('addon', [hub])
    updates.publishSnapshot('addon', [agent], 'agent-a')

    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit.mock.calls[0]![0].data).toMatchObject({
      nodeId: 'hub',
      nodeIds: ['hub'],
      // Even the hub's own rows say which node they are about — a list with
      // unlabelled lines in it cannot be read on a cluster.
      packages: [{ packageName: '@dominevo/addon-pipeline', nodeId: 'hub' }],
    })
    expect(emit.mock.calls[1]![0].data).toMatchObject({
      nodeId: 'agent-a',
      nodeIds: ['agent-a'],
      packages: [{ packageName: '@dominevo/addon-ai', nodeId: 'agent-a' }],
    })
    expect(emit.mock.calls[1]![0].data['packages']).toHaveLength(1)
  })

  it('emits the server snapshot per node, and a node that did not change stays quiet', () => {
    const emit = vi.fn<(event: SystemEvent) => void>()
    const updates = new UpdateAvailabilityEmitter(busOf(emit), { type: 'core', id: 'updates' })
    const hub = {
      target: 'server' as const,
      packageName: '@dominevo/server',
      currentVersion: '1.0.1',
      latestVersion: '1.0.2',
      nodeId: 'hub',
    }
    const agent = { ...hub, nodeId: 'agent-a' }

    updates.publishSnapshot('server', [hub], 'hub')
    updates.publishSnapshot('server', [agent], 'agent-a')
    updates.publishSnapshot('server', [{ ...hub, latestVersion: '1.0.3' }], 'hub')

    expect(emit).toHaveBeenCalledTimes(3)
    expect(emit.mock.calls[0]![0].data).toMatchObject({ target: 'server', nodeIds: ['hub'] })
    expect(emit.mock.calls[1]![0].data).toMatchObject({ nodeIds: ['agent-a'] })
    expect(emit.mock.calls[2]![0].data).toMatchObject({
      latestVersion: '1.0.3',
      nodeIds: ['hub'],
    })
  })

  it('keeps hub and agent addon snapshots independent', () => {
    const emit = vi.fn<(event: SystemEvent) => void>()
    const updates = new UpdateAvailabilityEmitter(busOf(emit), {
      type: 'core',
      id: 'updates',
    })
    const hub = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-pipeline',
      currentVersion: '1.0.0',
      latestVersion: '1.1.0',
    }
    const agent = { ...hub, nodeId: 'agent-a' }

    updates.publishSnapshot('addon', [hub])
    updates.publishSnapshot('addon', [agent], 'agent-a')
    updates.publishSnapshot('addon', [hub])

    expect(emit).toHaveBeenCalledTimes(2)
  })

  describe('a check with no news (planning#1678)', () => {
    const pipeline = {
      target: 'addon' as const,
      packageName: '@dominevo/addon-pipeline',
      currentVersion: '1.2.3',
      latestVersion: '1.2.4',
    }
    const ai = { ...pipeline, packageName: '@dominevo/addon-ai' }

    function world() {
      const events: SystemEvent[] = []
      const bus = {
        emit: (event: SystemEvent) => void events.push(event),
      } as unknown as IEventBus
      return {
        events,
        updates: new UpdateAvailabilityEmitter(bus, { type: 'core', id: 'updates' }),
      }
    }

    it('says that nothing is behind any more, at every check', () => {
      const { events, updates } = world()
      updates.publishSnapshot('addon', [pipeline], 'agent-a')
      updates.publishSnapshot('addon', [], 'agent-a')
      updates.publishSnapshot('addon', [], 'agent-a')
      expect(events.map((event) => event.category)).toEqual([
        'update.available',
        'update.snapshot',
        'update.snapshot',
      ])
      expect(events[1]?.data).toEqual({ target: 'addon', nodeId: 'agent-a', packages: [] })
    })

    it('says what is left when one of the packages caught up', () => {
      const { events, updates } = world()
      updates.publishSnapshot('addon', [pipeline, ai], 'hub')
      updates.publishSnapshot('addon', [ai], 'hub')
      expect(events[1]).toMatchObject({
        category: 'update.snapshot',
        data: { packages: [{ packageName: '@dominevo/addon-ai', nodeId: 'hub' }] },
      })
    })

    it('says nothing after a check that was only partial', () => {
      const { events, updates } = world()
      updates.publishCandidates([])
      expect(events).toEqual([])
    })
  })
})
