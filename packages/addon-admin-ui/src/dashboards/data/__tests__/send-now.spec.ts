/** A command through the SDK's own client and a real socket: a hub that is away never runs it later. */
import {
  createSystem,
  isCommandOutcomeUnknownError,
  isHubNotConnectedError,
  type System,
} from '@dominevo/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { freePort, gate, LocalHub } from '../../../../../sdk/src/__tests__/local-hub'
import { getConnectionHealthStore, reportSdkConnectionState } from '../../../lib/connection-health'
import { sendNow } from '../../admin/send-now'

const LOCK = 101
const RETRY_MS = 20
/** No test waits this long: what is refused under it was not refused by it. */
const UNREACHED_MS = 60_000

interface PageOptions {
  /** `false` is the moment before the page notices that the socket is gone. */
  readonly told?: boolean
  readonly commandSendLimitMs?: number
}

interface OpenPage {
  readonly system: System
  readonly states: string[]
  /** How the command ended: `done`, or its error. */
  readonly press: (deadlineMs?: number) => Promise<unknown>
  readonly close: () => void
}

let hub: LocalHub
let page: OpenPage

async function open(options: PageOptions = {}): Promise<OpenPage> {
  const { told = true, commandSendLimitMs = UNREACHED_MS } = options
  const states: string[] = []
  const system = createSystem({
    serverUrl: hub.url,
    useWebSocket: true,
    retryDelayMs: RETRY_MS,
    maxRetryDelayMs: RETRY_MS,
    commandSendLimitMs,
  })
  const stopTelling = system.subscribeConnectionEvents((state) => {
    states.push(state)
    if (told) reportSdkConnectionState(state)
  })
  const press = (deadlineMs = UNREACHED_MS): Promise<unknown> =>
    sendNow(
      (signal) => system.trpcClient.lockControl.unlock.mutate({ deviceId: LOCK }, { signal }),
      deadlineMs,
    ).then(
      () => 'done',
      (error: unknown) => error,
    )
  // Silent first: a closing socket must not speak in the next test.
  const close = (): void => {
    stopTelling()
    system.close()
  }
  await system.getMe()
  return { system, states, press, close }
}

async function hubGoes(): Promise<void> {
  await hub.stop()
  await vi.waitFor(() => expect(page.states.at(-1)).toBe('disconnected'))
}

/** The hub is gone and the page still believes that it is connected. */
async function hubGoesUnnoticed(): Promise<void> {
  await hubGoes()
  expect(getConnectionHealthStore().getSnapshot().kind).toBe('connected')
}

/** The answers to later questions: whatever was queued has been delivered before them. */
async function hubIsBack(): Promise<void> {
  await hub.start()
  await vi.waitFor(() => expect(page.states.at(-1)).toBe('connected'))
  await page.system.getMe()
  await page.system.getMe()
}

beforeEach(async () => {
  // The socket of Node refuses the events of the test page.
  vi.stubGlobal('WebSocket', WebSocket)
  vi.stubGlobal('fetch', () => Promise.reject(new Error('down')))
  reportSdkConnectionState('connected')
  hub = new LocalHub(await freePort())
  await hub.start()
})
afterEach(async () => {
  hub.answerGate?.open()
  page.close()
  await hub.stop()
  reportSdkConnectionState('connected')
  vi.unstubAllGlobals()
})

describe('a command to a hub', () => {
  it('runs while it is connected', async () => {
    page = await open()
    expect(await page.press()).toBe('done')
    expect(hub.unlocked).toEqual([LOCK])
  })

  it('is refused while the hub is away, and is not delivered when it is back', async () => {
    page = await open()
    await hubGoes()
    const pressed = page.press()
    await hubIsBack()
    expect(hub.unlocked).toEqual([])
    expect(await pressed).toSatisfy(isHubNotConnectedError)
  })

  it('is given up at the send limit of the SDK when nobody noticed that the hub went', async () => {
    page = await open({ told: false, commandSendLimitMs: 30 })
    await hubGoesUnnoticed()
    expect(await page.press()).toSatisfy(isHubNotConnectedError)
    await hubIsBack()
    expect(hub.unlocked).toEqual([])
  })

  it('is given up as soon as the page notices', async () => {
    page = await open({ told: false })
    await hubGoesUnnoticed()
    const pressed = page.press()
    reportSdkConnectionState('disconnected')
    expect(await pressed).toSatisfy(isHubNotConnectedError)
    await hubIsBack()
    expect(hub.unlocked).toEqual([])
  })
})

describe('a command the hub received and did not answer', () => {
  beforeEach(() => {
    hub.answerGate = gate()
  })

  it('ends as unknown when the hub goes, and is not sent again', async () => {
    page = await open()
    const pressed = page.press()
    await vi.waitFor(() => expect(hub.unlocked).toEqual([LOCK]))
    await hubGoes()
    expect(await pressed).toSatisfy(isCommandOutcomeUnknownError)
    await hubIsBack()
    expect(hub.unlocked).toEqual([LOCK])
  })

  it('ends as unknown at the deadline of the page', async () => {
    page = await open()
    expect(await page.press(300)).toSatisfy(isCommandOutcomeUnknownError)
    expect(hub.unlocked).toEqual([LOCK])
  })
})
