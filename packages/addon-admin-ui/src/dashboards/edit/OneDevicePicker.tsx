/** Choosing the one device a widget is of. A container is a row like the others and stands for its main child. */
import { DeviceValuePicker, FormField } from '@dominevo/ui-library'
import { type ReactNode, useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useContainers, useMainChild } from '../data/rooms'
import { containerOver, mainChildOf } from '../model/containers'
import type { CoreOffer } from './offers'

/** Which devices the picker shows; empty for every device. */
export type DeviceLimits = Pick<CoreOffer, 'deviceTypes' | 'excludeTypes' | 'requires'>

/** A widget for one kind of device is for the device that is of that kind, never for a child of it. */
const isOfOneKind = ({ deviceTypes, requires }: DeviceLimits): boolean =>
  deviceTypes !== undefined || requires !== undefined

/** Hands over the main child of what was chosen. The last choice counts, and none once it is closed. */
export function useDeviceChoice(
  callerId: string,
  limits: DeviceLimits,
  onPick: (deviceId: number) => void,
): (deviceId: number) => void {
  const mainChild = useMainChild(callerId)
  const turn = useRef(0)
  useEffect(
    () => () => {
      turn.current += 1
    },
    [],
  )
  const asIs = isOfOneKind(limits)
  return useCallback(
    (deviceId) => {
      turn.current += 1
      const mine = turn.current
      if (asIs) return onPick(deviceId)
      void mainChild(deviceId).then((main) => {
        if (turn.current === mine) onPick(main)
      })
    },
    [mainChild, asIs, onPick],
  )
}

export interface OneDevicePickerProps {
  readonly callerId: string
  readonly deviceId: number | undefined
  readonly limits?: DeviceLimits
  readonly onPick: (deviceId: number) => void
}

const NO_LIMITS: DeviceLimits = {}

export function OneDevicePicker(props: OneDevicePickerProps): ReactNode {
  const { callerId, deviceId, limits = NO_LIMITS, onPick } = props
  const { t } = useTranslation()
  const containers = useContainers(callerId)
  const taken = useRef<number>(undefined)
  const settle = useDeviceChoice(callerId, limits, (main) => {
    if (main !== taken.current) onPick(main)
  })
  /** Taken at once, so "Done" never stores the device before it. The hub's answer may still correct it. */
  const choose = (chosen: number): void => {
    const known = isOfOneKind(limits) ? chosen : mainChildOf(containers, chosen)
    taken.current = known
    onPick(known)
    settle(chosen)
  }
  const { deviceTypes, excludeTypes, requires } = limits
  const over =
    deviceId === undefined || isOfOneKind(limits) ? undefined : containerOver(containers, deviceId)
  const shown = over ?? deviceId
  return (
    <FormField label={t('dashboards.edit.settings.device')}>
      <DeviceValuePicker
        pick="device"
        clearable={false}
        value={shown === undefined ? null : { deviceId: shown }}
        onChange={(next) => next !== null && choose(next.deviceId)}
        {...(deviceTypes && { fixedTypes: deviceTypes })}
        {...(excludeTypes && { excludeTypes })}
        {...(requires && { requires })}
      />
    </FormField>
  )
}
