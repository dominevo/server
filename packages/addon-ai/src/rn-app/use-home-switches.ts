/**
 * use-home-switches — the lights and switches of an answer, turned on and off from its card (planning#1665). A tap is
 * the person's own and acts at once, with their permissions, like one on the device's page. The states are the hub's,
 * read again while the chat is open: a card of an hour ago does not show an hour ago.
 */
import { useCapClient, useNotice } from '@dominevo/viewer-kit'
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Exchange } from './chat-model.js'
import { useChatText } from './use-chat-text.js'

const READ_EVERY_MS = 10_000
const DEADLINE_MS = 5_000
/** The newest ones of a long conversation. */
const MOST = 50

export interface HomeSwitches {
  /** On or off now; `undefined`: the hub has not said since the answer. */
  readonly on: (deviceId: number) => boolean | undefined
  readonly busy: (deviceId: number) => boolean
  readonly set: (device: SwitchedDevice, on: boolean) => void
}
export interface SwitchedDevice {
  readonly deviceId: number
  readonly name: string
}

/** Without a home to act on, nothing is known and nothing is done. */
export const HomeSwitchesContext = createContext<HomeSwitches>({
  on: () => undefined,
  busy: () => false,
  set: () => undefined,
})

/** The devices of a conversation that can be switched, the newest first. */
export function switchesOf(exchanges: readonly Exchange[]): readonly number[] {
  const ids = exchanges
    .toReversed()
    .flatMap(({ looks }) => looks)
    .flatMap(({ block }) => (block?.type === 'devices' ? block.rows : []))
    .filter(({ control }) => control)
    .map(({ deviceId }) => deviceId)
  return [...new Set(ids)].slice(0, MOST)
}

type States = Readonly<Record<string, boolean>>

function readStates(value: unknown): States {
  const entries = typeof value === 'object' && value !== null ? Object.entries(value) : []
  return Object.fromEntries(
    entries.flatMap(([id, statuses]) => {
      const status: unknown =
        typeof statuses === 'object' && statuses !== null ? Reflect.get(statuses, 'switch') : null
      const on: unknown =
        typeof status === 'object' && status !== null ? Reflect.get(status, 'on') : null
      return typeof on === 'boolean' ? [[id, on]] : []
    }),
  )
}

export function useHomeSwitches(exchanges: readonly Exchange[]): HomeSwitches {
  const hub = useCapClient()
  const notice = useNotice()
  const text = useChatText()
  const [states, setStates] = useState<States>({})
  /** What each tap that is on its way wants. */
  const [going, setGoing] = useState<States>({})
  const taps = useRef(0)
  const ids = switchesOf(exchanges).join(',')

  const read = useCallback(async (): Promise<void> => {
    if (ids === '') return
    const tapsBefore = taps.current
    try {
      const said = await hub.query(
        'deviceManager',
        'getDeviceStatusAggregateBatch',
        { deviceIds: ids.split(',').map(Number), caps: ['switch'] },
        { deadlineMs: DEADLINE_MS },
      )
      // Read before a tap: it says how it was.
      if (taps.current === tapsBefore) setStates(readStates(said))
    } catch {
      // Not heard: what was known stays, and is asked again.
    }
  }, [hub, ids])

  useEffect(() => {
    void read()
    if (ids === '') return undefined
    const timer = setInterval(() => void read(), READ_EVERY_MS)
    return () => clearInterval(timer)
  }, [read, ids])

  const set = useCallback(
    async ({ deviceId, name }: SwitchedDevice, on: boolean): Promise<void> => {
      taps.current += 1
      setGoing((now) => ({ ...now, [deviceId]: on }))
      try {
        await hub.mutate('switch', 'setState', { deviceId, on })
        setStates((now) => ({ ...now, [deviceId]: on }))
      } catch {
        notice({ title: text('chat.switch.failed', { name }) })
      }
      taps.current += 1
      setGoing(({ [String(deviceId)]: _done, ...others }) => others)
    },
    [hub, notice, text],
  )

  return useMemo(
    () => ({
      on: (deviceId) => going[deviceId] ?? states[deviceId],
      busy: (deviceId) => going[deviceId] !== undefined,
      set: (device, on) => void set(device, on),
    }),
    [going, states, set],
  )
}
