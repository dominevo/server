import { describe, expect, it } from 'vitest'
import { opsStatus } from '../mcp/ops-status.js'
import { fakeHub, noSessionContext } from './ops-fake-hub.js'

const node = (id: string, extra: object = {}): object => ({
  id,
  isOnline: true,
  isHub: id === 'hub',
  addons: [{ capabilities: ['a', 'b'] }, { capabilities: ['b', 'c'] }],
  ...extra,
})

describe('ops_status', () => {
  it('says a wrapper image update is available while the server closure is current', async () => {
    const { ctx } = fakeHub({
      'nodes.topology': [node('hub')],
      'serverManagement.getServerPackageStatus': {
        runningVersion: '1.2.3',
        updateAvailable: false,
        imageContract: {
          state: 'behind-patch',
          seedVersion: '0.1.99',
          contractVersion: '0.1.104',
        },
        wrapper: { kind: 'docker' },
      },
      'alerts.list': [],
      'addons.listUpdates': [],
    })
    const out = await opsStatus(ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.nodes?.[0]).toMatchObject({
      updateAvailable: false,
      wrapperUpdateAvailable: true,
      wrapperFrom: '0.1.99',
      wrapperTo: '0.1.104',
    })
  })

  it('answers no-session without a hub', async () => {
    const out = await opsStatus(noSessionContext())
    expect(out).toMatchObject({ status: 'no-session' })
  })

  it('summarises nodes, versions, capless nodes, alerts and updates', async () => {
    const { ctx, calls } = fakeHub({
      'nodes.topology': [
        node('hub'),
        node('agent-1', { addons: [], capabilitiesRegistered: false }),
        node('agent-2', { isOnline: false }),
      ],
      'serverManagement.getServerPackageStatus': (i: unknown) => ({
        runningVersion: i === undefined ? '1.2.3' : '1.2.0',
      }),
      'alerts.list': [
        { severity: 'warning', title: 'w', status: 'active' },
        { severity: 'critical', title: 'c', status: 'active' },
        { severity: 'info', title: 'old', status: 'resolved' },
      ],
      'addons.listUpdates': [
        {
          name: 'x',
          currentVersion: '1',
          latestVersion: '2',
          category: 'addon',
          isSystem: false,
        },
      ],
    })
    const out = await opsStatus(ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    const byId = Object.fromEntries((out.nodes ?? []).map((n) => [n.id, n]))
    expect(byId['hub']).toMatchObject({
      serverVersion: '1.2.3',
      capabilityCount: 3,
      flags: [],
    })
    expect(byId['agent-1']).toMatchObject({
      serverVersion: '1.2.0',
      flags: ['online-but-capless'],
    })
    expect(byId['agent-2']).toMatchObject({
      online: false,
      serverVersion: null,
    })
    expect(out.alerts).toMatchObject({
      active: 2,
      top: [{ severity: 'critical' }, { severity: 'warning' }],
    })
    expect(out.addonsNeedingUpdate?.items).toEqual([{ name: 'x', from: '1', to: '2' }])
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
    expect(JSON.stringify(out)).not.toContain('tok-should-never')
  })

  it('lists a core addon update as held with the server, not as pending', async () => {
    const { ctx } = fakeHub({
      'nodes.topology': [node('hub')],
      'alerts.list': [],
      'addons.listUpdates': [
        {
          name: 'addon-admin-ui',
          currentVersion: '0.1.80',
          latestVersion: '0.1.81',
          category: 'core',
          isSystem: false,
        },
        {
          name: 'addon-x',
          currentVersion: '1',
          latestVersion: '2',
          category: 'addon',
          isSystem: false,
        },
      ],
    })
    const out = await opsStatus(ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.addonsNeedingUpdate?.items.map((i) => i.name)).toEqual(['addon-x'])
    expect(out.addonsNeedingUpdate?.heldWithServer).toEqual([
      {
        name: 'addon-admin-ui',
        from: '0.1.80',
        to: '0.1.81',
        reason: 'ships-with-server',
      },
    ])
  })

  it('reports a failed read as null with a reason, never an empty list', async () => {
    const { ctx } = fakeHub({
      'nodes.topology': new Error('boom'),
      'alerts.list': new Error('down'),
      'addons.listUpdates': [],
    })
    const out = await opsStatus(ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.nodes).toBeNull()
    expect(out.alerts).toBeNull()
    expect(out.addonsNeedingUpdate).toEqual({
      items: [],
      truncated: 0,
      installedNewer: [],
      heldWithServer: [],
      node: 'hub',
    })
    expect(out.unavailable['nodes']).toContain('boom')
    expect(out.unavailable['alerts']).toContain('down')
  })

  it('does not call admin-only procedures with a protected credential', async () => {
    const { ctx, calls } = fakeHub({ 'alerts.list': [] }, 'protected')
    const out = await opsStatus(ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    expect(out.nodes).toBeNull()
    expect(out.unavailable['nodes']).toContain('admin')
    expect(calls.map((c) => c.path)).toEqual(['alerts.list'])
  })
})
