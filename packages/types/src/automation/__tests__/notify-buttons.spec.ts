import { describe, expect, it, vi } from 'vitest'
import { instanceApiOverTargets } from '../../addon/notification-targets.js'
import type { IScopedLogger, LogExtras } from '../../interfaces/logging.js'
import { type ExportEntityApi, sendToExportedTarget } from '../export-entities.js'
import { AutomationNotifyStepSchema } from '../recipe.js'
import { type NotifyBodyEnv, runNotifyBody } from '../step-bodies.js'

interface Line {
  readonly level: 'info' | 'warn'
  readonly message: string
  readonly extras: LogExtras | undefined
}

function makeLogger(lines: Line[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: (message, extras) => void lines.push({ level: 'info', message, extras }),
    warn: (message, extras) => void lines.push({ level: 'warn', message, extras }),
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const TARGET = {
  id: 't1',
  name: 'Phone',
  kind: 'ntfy',
  addonId: 'notifier-ntfy',
  enabled: true,
  config: {},
}

type Mint = NonNullable<ExportEntityApi['notificationRules']>['mintDeviceCommandButtons']['mutate']
type Send = ExportEntityApi['notificationOutput']['send']['mutate']

function makeApi(mint: Mint, send: Send): ExportEntityApi {
  return {
    actions: {
      list: { query: async () => [] },
      run: { mutate: async () => ({ runId: 'r1', outcome: 'started' as const }) },
    },
    ...instanceApiOverTargets(() => [TARGET]),
    notificationOutput: { send: { mutate: send } },
    notificationRules: { mintDeviceCommandButtons: { mutate: mint } },
  }
}

const RESTART = { label: 'Riavvia VM CCU', deviceId: 5856, actionId: 'workload.restart' }

describe('a notify step with buttons — the recipe', () => {
  const base = { kind: 'notify', targetId: 't1', body: 'fault still active' }

  it('accepts a vocabulary action on a device', () => {
    const parsed = AutomationNotifyStepSchema.safeParse({ ...base, buttons: [RESTART] })
    expect(parsed.success).toBe(true)
    expect(parsed.data?.buttons).toEqual([RESTART])
  })

  it('refuses an action the vocabulary does not know', () => {
    const parsed = AutomationNotifyStepSchema.safeParse({
      ...base,
      buttons: [{ ...RESTART, actionId: 'workload.explode' }],
    })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues[0]?.path).toEqual(['buttons', 0, 'actionId'])
  })

  it('refuses an action that needs values a tap cannot carry', () => {
    const parsed = AutomationNotifyStepSchema.safeParse({
      ...base,
      buttons: [{ ...RESTART, actionId: 'cover.position' }],
    })
    expect(parsed.success).toBe(false)
  })

  it('refuses a fourth button and an empty label', () => {
    expect(
      AutomationNotifyStepSchema.safeParse({
        ...base,
        buttons: [RESTART, RESTART, RESTART, RESTART],
      }).success,
    ).toBe(false)
    expect(
      AutomationNotifyStepSchema.safeParse({ ...base, buttons: [{ ...RESTART, label: '' }] })
        .success,
    ).toBe(false)
  })
})

describe('a notify step with buttons — the body', () => {
  function env(send: NotifyBodyEnv['send'], infos: string[]): NotifyBodyEnv {
    return {
      vars: { vm: 'CCU' },
      substitute: (value) =>
        typeof value === 'string' ? value.replace('{{vars.vm}}', 'CCU') : value,
      sleep: async () => undefined,
      now: () => 0,
      isAborted: () => false,
      number: (input) => (typeof input === 'number' ? input : 0),
      info: (message) => void infos.push(message),
      send,
    }
  }

  it('hands the buttons to the sender, labels substituted', async () => {
    const send = vi.fn<NotifyBodyEnv['send']>(async () => ({ status: 'sent' }))
    await runNotifyBody(
      {
        kind: 'notify',
        targetId: 't1',
        body: 'x',
        buttons: [{ ...RESTART, label: 'Riavvia VM {{vars.vm}}' }],
      },
      env(send, []),
    )
    expect(send).toHaveBeenCalledWith({ targetId: 't1', body: 'x', buttons: [RESTART] })
  })

  it('sends no buttons field for a step without any', async () => {
    const send = vi.fn<NotifyBodyEnv['send']>(async () => ({ status: 'sent' }))
    await runNotifyBody({ kind: 'notify', targetId: 't1', body: 'x' }, env(send, []))
    expect(send).toHaveBeenCalledWith({ targetId: 't1', body: 'x' })
  })

  it('says in the run when a button was dropped', async () => {
    const infos: string[] = []
    await runNotifyBody(
      { kind: 'notify', targetId: 't1', body: 'x', buttons: [RESTART] },
      env(
        async () => ({
          status: 'sent',
          droppedButtons: [{ label: RESTART.label, reason: 'no-public-url' }],
        }),
        infos,
      ),
    )
    expect(infos).toHaveLength(1)
    expect(infos[0]).toContain('without')
  })
})

describe('sendToExportedTarget with buttons', () => {
  const minted = {
    id: 'button-1',
    label: RESTART.label,
    url: 'https://hub.example.com/nc/a/1',
    mode: 'background' as const,
  }

  it('mints through the notification centre and attaches the actions', async () => {
    const mint = vi.fn<Mint>(async () => ({ actions: [minted], dropped: [] }))
    const send = vi.fn<Send>(async () => ({ success: true }))
    const result = await sendToExportedTarget(makeApi(mint, send), makeLogger([]), {
      exporter: 'automation',
      targetId: 't1',
      notification: { body: 'hi' },
      buttons: [RESTART],
    })
    expect(result).toEqual({ status: 'sent' })
    expect(mint).toHaveBeenCalledWith({
      targetId: 't1',
      buttons: [{ id: 'button-1', ...RESTART }],
    })
    expect(send.mock.calls[0]?.[0].notification.actions).toEqual([minted])
  })

  it('never asks the centre when the step has no button', async () => {
    const mint = vi.fn<Mint>(async () => ({ actions: [], dropped: [] }))
    const send = vi.fn<Send>(async () => ({ success: true }))
    await sendToExportedTarget(makeApi(mint, send), makeLogger([]), {
      exporter: 'automation',
      targetId: 't1',
      notification: { body: 'hi' },
    })
    expect(mint).not.toHaveBeenCalled()
    expect(send.mock.calls[0]?.[0].notification.actions).toBeUndefined()
  })

  it('still sends when the mint throws, and logs the lost button per device', async () => {
    const lines: Line[] = []
    const send = vi.fn<Send>(async () => ({ success: true }))
    const result = await sendToExportedTarget(
      makeApi(async () => {
        throw new Error('provider not reachable')
      }, send),
      makeLogger(lines),
      { exporter: 'automation', targetId: 't1', notification: { body: 'hi' }, buttons: [RESTART] },
    )
    expect(result).toEqual({
      status: 'sent',
      droppedButtons: [{ label: RESTART.label, reason: 'mint-failed' }],
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.[0].notification.actions).toBeUndefined()
    const warn = lines.find((l) => l.level === 'warn')
    expect(warn?.extras?.tags).toMatchObject({ deviceId: 5856 })
  })

  it('sends without the buttons, logged, when the caller has no button mint', async () => {
    const lines: Line[] = []
    const send = vi.fn<Send>(async () => ({ success: true }))
    const { notificationRules: _none, ...withoutMint } = makeApi(async () => {
      throw new Error('never called')
    }, send)
    const result = await sendToExportedTarget(withoutMint, makeLogger(lines), {
      exporter: 'ha',
      targetId: 't1',
      notification: { body: 'hi' },
      buttons: [RESTART],
    })
    expect(result).toEqual({
      status: 'sent',
      droppedButtons: [{ label: RESTART.label, reason: 'mint-failed' }],
    })
    expect(send.mock.calls[0]?.[0].notification.actions).toBeUndefined()
    expect(lines.find((l) => l.level === 'warn')?.extras?.tags).toMatchObject({ deviceId: 5856 })
  })

  it('reports a button the centre dropped, with its reason', async () => {
    const lines: Line[] = []
    const result = await sendToExportedTarget(
      makeApi(
        async () => ({ actions: [], dropped: [{ id: 'button-1', reason: 'link-only-target' }] }),
        async () => ({ success: true }),
      ),
      makeLogger(lines),
      { exporter: 'automation', targetId: 't1', notification: { body: 'hi' }, buttons: [RESTART] },
    )
    expect(result).toEqual({
      status: 'sent',
      droppedButtons: [{ label: RESTART.label, reason: 'link-only-target' }],
    })
    expect(lines.find((l) => l.level === 'warn')?.extras?.tags).toMatchObject({ deviceId: 5856 })
  })
})
