import type { LightRgb } from '@dominevo/types'
import type { SwitchTimerActions, SwitchTimerModel } from '../../parts/switch-timer-model'
import type { CardCommon, CardCommonActions } from '../../shell/model'

export interface LightCardModel {
  readonly common: CardCommon
  /** Null when the switch state is not known. */
  readonly on: boolean | null
  readonly since: string | null
  /** 1..100; null for a light without a level. */
  readonly brightness: number | null
  /** The colour it shines with, as reported; null draws the theme's lit colour. */
  readonly color: LightRgb | null
  /** It takes a colour (rgb or hsv): the Colour popover. */
  readonly palette: boolean
  /** It takes a white temperature: the White popover, at this kelvin (null = not reported). */
  readonly white: { readonly kelvin: number | null } | null
  /** The switch's timed run; null when the device binds none. */
  readonly timer: SwitchTimerModel | null
}

export interface LightCardActions extends CardCommonActions, SwitchTimerActions {
  readonly onPower: (on: boolean) => void
  readonly onBrightness: (level: number) => void
  readonly onColor: (color: LightRgb) => void
  readonly onWhite: (kelvin: number) => void
}
