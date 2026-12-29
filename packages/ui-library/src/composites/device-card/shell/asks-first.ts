import { type Context, createContext, useContext } from 'react'

/** Set by `DeviceCardFrameProvider asksFirst`. */
export const DeviceCardAsksFirstContext: Context<boolean> = createContext(false)

/**
 * Whether the host wants a lock and an alarm to ask before every command, also the ones a card runs
 * on one press elsewhere: locking, and arming without a code.
 */
export const useDeviceCardAsksFirst = (): boolean => useContext(DeviceCardAsksFirstContext)
