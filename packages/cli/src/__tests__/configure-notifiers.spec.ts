import { describe, expect, it } from 'vitest'
import {
  configureNotificationTargets,
  configureNotifiers,
  testNotificationTarget,
  upsertNotificationTarget,
} from '../mcp/configure-notifiers.js'
import {
  ADDRESSES,
  asProtectedTier,
  dryRunOf,
  gatedHub,
  notificationTargetAnswers,
  writes,
} from './configure-fixtures.js'

const ntfyKind = {
  kind: 'ntfy',
  label: 'ntfy',
  addonId: 'notifiers',
  supportsDiscovery: false,
  destinationKeys: ['serverUrl'],
  configSchema: {
    sections: [
      {
        id: 'connection',
        fields: [
          {
            type: 'text',
            key: 'serverUrl',
            label: 'Server URL',
            default: 'https://ntfy.sh',
          },
          { type: 'password', key: 'topic', label: 'Topic', required: true },
          { type: 'password', key: 'token', label: 'Access token' },
          {
            type: 'select',
            key: 'priority',
            label: 'Priority',
            options: [{ value: 'low' }, { value: 'high' }],
          },
        ],
      },
    ],
  },
}

const answers = (extra: { [path: string]: unknown } = {}): { [path: string]: unknown } => ({
  'notificationOutput.listTargetKinds': [ntfyKind],
  ...notificationTargetAnswers([
    {
      id: 'ntfy-1',
      name: 'Phone',
      kind: 'ntfy',
      enabled: true,
      config: {
        serverUrl: 'https://ntfy.sh',
        topic: { $secret: 'ref-1', v: 1, set: true },
        ownerUserId: 'u1',
      },
    },
    {
      id: 'ntfy-2',
      name: 'Bare',
      kind: 'ntfy',
      enabled: true,
      config: { serverUrl: 'https://ntfy.sh' },
    },
  ]),
  'localNetwork.getAddresses': ADDRESSES,
  ...extra,
})

describe('configure_notifiers / configure_notification_targets', () => {
  it('lists the form fields and marks the password fields secret', async () => {
    const { ctx } = gatedHub(answers())
    const out = await configureNotifiers(ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    const ntfy = out.notifiers?.find((n) => n.kind === 'ntfy')
    expect(ntfy?.secretFields).toEqual(['topic', 'token'])
    expect(ntfy?.fields?.find((f) => f.key === 'topic')).toMatchObject({
      secret: true,
      required: true,
    })
  })

  it('shows a stored secret only as set/unset and flags the incomplete target', async () => {
    const { ctx } = gatedHub(answers())
    const out = await configureNotificationTargets(ctx)
    if (out.status !== 'ok') throw new Error('expected ok')
    const [phone, bare] = out.targets ?? []
    expect(phone?.secrets).toEqual({ topic: 'set', token: 'unset' })
    expect(phone?.config).not.toHaveProperty('topic')
    expect(phone?.incomplete).toEqual([])
    expect(bare?.incomplete).toEqual(['topic'])
    expect(JSON.stringify(out)).not.toContain('__redacted__')
  })
})

describe('configure_notification_target_upsert', () => {
  const create = {
    kind: 'ntfy',
    name: 'Kitchen',
    config: { serverUrl: 'https://ntfy.example.test' },
  }

  it('previews without writing, then creates with the non-secret fields and reports the secret as required', async () => {
    const hub = gatedHub(answers({ 'integrationInstances.createInstance': { id: 'ntfy-new' } }))
    const dry = dryRunOf(await upsertNotificationTarget(hub.ctx, create, undefined))
    expect(writes(hub.calls)).toHaveLength(0)
    expect(JSON.stringify(dry.describe)).toContain('secret-required')
    expect(JSON.stringify(dry.describe)).toContain('open \\"Kitchen\\"')
    expect(dry.token).toBeDefined()

    const done = await upsertNotificationTarget(hub.ctx, create, dry.token)
    const sent = writes(hub.calls)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.path).toBe('integrationInstances.createInstance')
    expect(sent[0]?.input).toMatchObject({
      addonId: 'notifiers',
      kind: 'ntfy',
      name: 'Kitchen',
      values: { serverUrl: 'https://ntfy.example.test' },
    })
    expect(done).toMatchObject({
      status: 'executed',
      result: {
        created: true,
        incompleteUntilSecretSet: [{ status: 'secret-required', field: 'topic' }],
      },
    })
  })

  it('refuses, naming the kinds served, when the addon does not describe the kind (no failed create)', async () => {
    const hub = gatedHub(answers({ 'integrationInstances.describe': { kinds: [] } }))
    const dry = dryRunOf(await upsertNotificationTarget(hub.ctx, create, undefined))
    expect(JSON.stringify(dry.describe)).toContain(
      'does not serve a \\"ntfy\\" notification target',
    )
    expect(dry.token).toBeUndefined()
    expect(writes(hub.calls)).toHaveLength(0)
  })

  it('does not pick a same-id kind that serves another function', async () => {
    const hub = gatedHub(
      answers({
        'integrationInstances.describe': { kinds: [{ id: 'ntfy', functionCap: 'something-else' }] },
      }),
    )
    const dry = dryRunOf(await upsertNotificationTarget(hub.ctx, create, undefined))
    expect(dry.token).toBeUndefined()
    expect(writes(hub.calls)).toHaveLength(0)
  })

  it('an update addresses the instance by id and sends no kind', async () => {
    const hub = gatedHub(answers({ 'integrationInstances.updateInstance': {} }))
    const args = {
      ...create,
      targetId: 'ntfy-2',
      config: { serverUrl: 'https://ntfy.example.test' },
    }
    const dry = dryRunOf(await upsertNotificationTarget(hub.ctx, args, undefined))
    expect(dry.token).toBeDefined()
    await upsertNotificationTarget(hub.ctx, args, dry.token)
    expect(writes(hub.calls)[0]?.path).toBe('integrationInstances.updateInstance')
    expect(writes(hub.calls)[0]?.input).not.toHaveProperty('kind')
  })

  it('refuses a secret supplied as an argument, drops its value and names the admin link', async () => {
    const hub = gatedHub(answers())
    const out = await upsertNotificationTarget(
      hub.ctx,
      {
        ...create,
        config: {
          serverUrl: 'https://x.example.test',
          topic: 'hunter2-topic',
        },
      },
      undefined,
    )
    expect(dryRunOf(out).token).toBeUndefined()
    const shown = JSON.stringify(out)
    expect(shown).toContain('secret-required')
    expect(shown).toContain('https://hub.example.test/notifications')
    expect(shown).not.toContain('hunter2-topic')
    expect(writes(hub.calls)).toHaveLength(0)
  })

  it('builds the admin link from the address the CLI is configured with, never the hub palette port', async () => {
    const hub = gatedHub(
      answers({
        'localNetwork.getAddresses': {
          roles: { appConnections: { resolved: ['http://192.0.2.9:4480'] } },
        },
      }),
    )
    const outcome = await hub.ctx.hub()
    if (!outcome.ok) throw new Error('no connection')
    const inner = outcome.connection.client
    const ctx = {
      ...hub.ctx,
      hub: async () => ({
        ...outcome,
        connection: {
          ...outcome.connection,
          client: {
            baseUrl: 'https://hub.example.test:4443/',
            call: (...a: Parameters<typeof inner.call>) => inner.call(...a),
          },
        },
      }),
    }
    const out = await upsertNotificationTarget(
      ctx,
      { ...create, config: { serverUrl: 'https://x.example.test', topic: 'hunter2-topic' } },
      undefined,
    )
    const shown = JSON.stringify(out)
    expect(shown).toContain('https://hub.example.test:4443/notifications')
    expect(shown).not.toContain('4480')
    expect(shown).toContain('configure_secret_request')
  })

  it('a credential-named key the form does not know is treated as secret too', async () => {
    const hub = gatedHub(answers())
    const out = await upsertNotificationTarget(
      hub.ctx,
      { ...create, config: { anything_token: 'zzz-secret-value' } },
      undefined,
    )
    expect(dryRunOf(out).token).toBeUndefined()
    expect(JSON.stringify(out)).toContain('secret-required')
    expect(JSON.stringify(out)).not.toContain('zzz-secret-value')
  })

  it('validates against the kind schema: unknown field, bad select value', async () => {
    const hub = gatedHub(answers())
    const unknown = JSON.stringify(
      await upsertNotificationTarget(hub.ctx, { ...create, config: { nope: 1 } }, undefined),
    )
    expect(unknown).toContain('fields not in the \\"ntfy\\" form: nope')
    const bad = JSON.stringify(
      await upsertNotificationTarget(
        hub.ctx,
        { ...create, config: { priority: 'urgent' } },
        undefined,
      ),
    )
    expect(bad).toContain('priority')
    expect(bad).not.toContain('confirm_token')
  })

  it('an edit sends only what the caller named, so the door keeps every stored secret', async () => {
    const hub = gatedHub(answers({ 'integrationInstances.updateInstance': { ok: true } }))
    const args = {
      targetId: 'ntfy-1',
      kind: 'ntfy',
      name: 'Phone 2',
      config: { priority: 'high' },
    }
    const dry = dryRunOf(await upsertNotificationTarget(hub.ctx, args, undefined))
    await upsertNotificationTarget(hub.ctx, args, dry.token)
    const sent = writes(hub.calls)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.path).toBe('integrationInstances.updateInstance')
    expect(sent[0]?.input).toEqual({
      addonId: 'notifiers',
      id: 'ntfy-1',
      name: 'Phone 2',
      values: { priority: 'high' },
    })
  })

  it('needs an admin session', async () => {
    const hub = gatedHub(answers())
    const out = await upsertNotificationTarget(await asProtectedTier(hub.ctx), create, undefined)
    expect(out).toMatchObject({ status: 'refused' })
    expect(hub.calls).toHaveLength(0)
  })
})

describe('configure_notification_target_test', () => {
  it('refuses an incomplete target, and sends only on confirm for a complete one', async () => {
    const hub = gatedHub(answers({ 'notificationOutput.testTarget': { success: true } }))
    const incomplete = await testNotificationTarget(hub.ctx, { targetId: 'ntfy-2' }, undefined)
    expect(JSON.stringify(incomplete)).toContain('secret-required')
    expect(dryRunOf(incomplete).token).toBeUndefined()

    const dry = dryRunOf(await testNotificationTarget(hub.ctx, { targetId: 'ntfy-1' }, undefined))
    expect(writes(hub.calls)).toHaveLength(0)
    const sent = await testNotificationTarget(hub.ctx, { targetId: 'ntfy-1' }, dry.token)
    expect(writes(hub.calls)).toHaveLength(1)
    expect(sent).toMatchObject({
      status: 'executed',
      result: { delivered: true },
    })
  })

  it('routes the test to the provider that owns the target (a second provider holds it)', async () => {
    const hub = gatedHub({
      'capabilities.getCapability': { providers: ['notifiers', 'provider-homeassistant'] },
      'integrationInstances.describe': (input: { addonId: string }) => ({
        kinds:
          input.addonId === 'provider-homeassistant'
            ? [{ id: 'homeassistant', functionCap: 'notification-output' }]
            : [{ id: 'ntfy', functionCap: 'notification-output' }],
      }),
      'integrationInstances.listInstances': (input: { addonId: string }) =>
        input.addonId === 'provider-homeassistant'
          ? [
              {
                id: 'ha-1',
                name: 'Home Assistant',
                kind: 'homeassistant',
                enabled: true,
                configured: true,
                formValues: { name: 'Home Assistant', enabled: true },
              },
            ]
          : [],
      'notificationOutput.listTargetKinds': [ntfyKind],
      'localNetwork.getAddresses': ADDRESSES,
      'notificationOutput.testTarget': (input: { addonId?: string }) =>
        input.addonId === 'provider-homeassistant'
          ? { success: true }
          : { success: false, error: "Unknown target 'ha-1'" },
    })
    const dry = dryRunOf(await testNotificationTarget(hub.ctx, { targetId: 'ha-1' }, undefined))
    const sent = await testNotificationTarget(hub.ctx, { targetId: 'ha-1' }, dry.token)
    expect(sent).toMatchObject({ status: 'executed', result: { delivered: true } })
    expect(writes(hub.calls)[0]?.input).toMatchObject({
      addonId: 'provider-homeassistant',
      targetId: 'ha-1',
    })
  })
})
