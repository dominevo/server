import type { HeroConfirm } from '@dominevo/types'
import type { UiTextFn } from '../../contexts/ui-text'

/**
 * The words of the confirmation an action asks first (`HeroAction.confirm`): the keys the
 * device card's host uses (`deviceHero.model.confirm.*`), so row and card ask the same thing.
 */
// i18n-ignore-start: English fallbacks of the deviceHero.model.confirm* catalog keys
const CONFIRM_COPY: Readonly<
  Record<
    HeroConfirm,
    {
      readonly key: string
      readonly title: string
      readonly message: string
      readonly confirm: string
    }
  >
> = {
  'off-while-running': {
    key: 'deviceHero.model.confirmOff',
    title: 'Turn off while running?',
    message: 'The device is running. Cutting its power now interrupts what it is doing.',
    confirm: 'Turn off',
  },
  unlock: {
    key: 'deviceHero.model.confirm.unlock',
    title: 'Unlock?',
    message: 'The lock will open.',
    confirm: 'Unlock',
  },
  install: {
    key: 'deviceHero.model.confirm.install',
    title: 'Install the update?',
    message: 'The device may restart and be unavailable for a while.',
    confirm: 'Install',
  },
  press: {
    key: 'deviceHero.model.confirm.press',
    title: 'Run it now?',
    message: 'The device acts as soon as you confirm.',
    confirm: 'Run',
  },
}
// i18n-ignore-end

/** What is asked about: the action's own word, and the device when the caller knows its name. */
export interface ConfirmSubject {
  readonly device?: string
  readonly label: string
  /** The value a slider sets, with its unit; absent = an action that takes none. */
  readonly value?: string
}

export interface ConfirmCopy {
  readonly title: string
  readonly message: string
  readonly confirm: string
}

/** Names the device and the action ("Open Garage door?"); the plain words when no device is known. */
export function confirmCopy(kind: HeroConfirm, t: UiTextFn, subject: ConfirmSubject): ConfirmCopy {
  const copy = CONFIRM_COPY[kind]
  const { device, label, value } = subject
  const message = t(`${copy.key}.message`, copy.message)
  if (device === undefined || device === '') {
    return {
      title: t(`${copy.key}.title`, copy.title),
      message,
      confirm: t(`${copy.key}.confirm`, copy.confirm),
    }
  }
  if (value !== undefined) {
    return {
      title: t('deviceHero.model.confirm.set.title', '{{device}}: {{label}} {{value}}?', {
        device,
        label,
        value,
      }),
      message,
      confirm: t('deviceHero.model.confirm.set.confirm', 'Set'),
    }
  }
  const title =
    kind === 'press'
      ? t('deviceHero.model.confirm.press.named', '{{label}} {{device}}?', { device, label })
      : t('deviceHero.model.confirm.named', '{{device}}: {{label}}?', { device, label })
  return { title, message, confirm: label }
}
