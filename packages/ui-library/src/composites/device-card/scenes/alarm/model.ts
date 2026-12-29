import type { AlarmActivity, AlarmArmMode } from '@dominevo/types'
import type { CardCommon, CardCommonActions } from '../../shell/model'

export type { AlarmArmMode }

/**
 * What the panel is doing. `pending`: the entry delay before it goes off.
 * `unknown`: bound, but no state is known; every mode and Disarmed are offered.
 */
export type { AlarmActivity }

export interface AlarmCardModel {
  readonly common: CardCommon
  readonly activity: AlarmActivity
  readonly since: string | null
  /** The mode it is armed (or arming) in; null when disarmed or not reported. */
  readonly mode: AlarmArmMode | null
  /** The modes the panel declares; the mode row draws Disarmed plus these. */
  readonly modes: readonly AlarmArmMode[]
  /** Arming and disarming ask for the panel's code. `null` = the panel cannot
   *  tell (D393), and the card asks for a code then too. */
  readonly codeRequired: boolean | null
  /** Its last command has not been answered: it takes no other. */
  readonly busy?: boolean
  readonly canArm: boolean
  readonly canDisarm: boolean
}

export interface AlarmCardActions extends CardCommonActions {
  readonly onArm: (mode: AlarmArmMode, code: string | null) => void
  readonly onDisarm: (code: string | null) => void
}
