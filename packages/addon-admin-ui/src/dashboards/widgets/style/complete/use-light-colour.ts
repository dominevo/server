/**
 * The colour and the white of a light. The detail of the hub has a few of each as buttons; any white
 * and the colours of the card of a light are asked of the capability itself.
 */
import { isHubNotConnectedError } from '@dominevo/sdk'
import {
  type ColorStatus,
  ColorStatusSchema,
  type DeviceDetail,
  DeviceFeature,
  type LightRgb,
  kelvinToMired,
  lightKelvinOf,
} from '@dominevo/types'
import { useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../../../contexts/auth-context'
import { sendNow } from '../../../data/send-now'
import { useDeviceStatus } from '../../../data/use-device-status'
import { drawnDevice } from '../../../detail/use-device-detail'
import { type CommandEffects, failureText, useProblem } from '../../use-tile-commands'
import type { ColourOffer } from './complete-parts'

const WHITES: ReadonlySet<string> = new Set(['color.warm', 'color.neutral', 'color.cool'])

export interface LightColour {
  readonly offer: ColourOffer
  /** `null` while it shines in a colour, or nobody knows. */
  readonly kelvin: number | null
  /** Why the last one was not set. */
  readonly problem: string | null
  readonly setWhite: (kelvin: number) => Promise<boolean>
  readonly setColour: (rgb: LightRgb) => Promise<boolean>
}

/** What a light takes: what the hub offers of it, the way it shines now, or what it says it can. */
export function colourOfferOf(
  { rows }: Pick<DeviceDetail, 'rows'>,
  status: ColorStatus | null,
  features: readonly string[] = [],
): ColourOffer {
  const has = (...wanted: readonly DeviceFeature[]): boolean =>
    wanted.some((feature) => features.includes(feature))
  const ids = rows.filter(({ id }) => id === 'color').flatMap(({ controls }) => controls)
  return {
    white:
      ids.some(({ id }) => WHITES.has(id)) ||
      status?.mode === 'mired' ||
      has(DeviceFeature.LightColorMired),
    colours:
      ids.some(({ id }) => !WHITES.has(id)) ||
      status?.mode === 'rgb' ||
      status?.mode === 'hsv' ||
      has(DeviceFeature.LightColorRgb, DeviceFeature.LightColorHsv),
  }
}

type Colour = Parameters<
  ReturnType<typeof useTrpcClient>['color']['setColor']['mutate']
>[0]['color']

export function useLightColour(
  detail: DeviceDetail,
  deviceId: number,
  effects: CommandEffects,
): LightColour {
  const client = useTrpcClient()
  const { t } = useTranslation()
  const { text: problem, tell } = useProblem()
  const device = drawnDevice(detail.tile, deviceId)
  const callerId = useAuth().user?.id
  const takesColour = detail.rows.some(({ id }) => id === 'color')
  // The detail offers no colour of a light that takes only RGB; what it can do does not change.
  const known = useQuery({
    queryKey: ['dashboards', callerId, 'features', device],
    enabled: takesColour,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () => {
      const found = await client.deviceManager.getDevice.query({ deviceId: device })
      return found?.features ?? []
    },
  })
  const read = useDeviceStatus({
    cap: 'color',
    deviceId: device,
    read: (input) => client.color.getStatus.query(input),
    schema: ColorStatusSchema,
    enabled: takesColour,
  })
  const status = read.status === 'ok' ? read.data : null
  const waiting = useRef<Colour | null>(null)
  const running = useRef<Promise<boolean> | null>(null)
  const send = async (color: Colour): Promise<boolean> => {
    tell(null)
    try {
      await sendNow((signal) =>
        client.color.setColor.mutate({ deviceId: device, color }, { signal }),
      )
      effects.settle()
      return true
    } catch (error) {
      // It may have changed: what is shown is read again, not guessed.
      if (!isHubNotConnectedError(error)) effects.settle()
      tell(failureText(error, t))
      return false
    }
  }
  const sendAll = async (): Promise<boolean> => {
    let ran = false
    while (waiting.current !== null) {
      const color = waiting.current
      waiting.current = null
      ran = await send(color)
    }
    running.current = null
    return ran
  }
  // One at a time, so the light ends on the last one asked for; those in between are never sent.
  const set = (color: Colour): Promise<boolean> => {
    waiting.current = color
    running.current ??= sendAll()
    return running.current
  }
  return {
    offer: colourOfferOf(detail, status, known.data),
    kelvin: lightKelvinOf(status),
    problem,
    setWhite: (kelvin) => set({ mode: 'mired', colorTemperature: kelvinToMired(kelvin) }),
    setColour: (rgb) => set({ mode: 'rgb', rgb }),
  }
}
