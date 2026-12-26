import type { HeroConfirm } from '@dominevo/types'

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

export function confirmCopy(
  kind: HeroConfirm,
  t: (key: string, fallback: string) => string,
): { readonly title: string; readonly message: string; readonly confirm: string } {
  const copy = CONFIRM_COPY[kind]
  return {
    title: t(`${copy.key}.title`, copy.title),
    message: t(`${copy.key}.message`, copy.message),
    confirm: t(`${copy.key}.confirm`, copy.confirm),
  }
}
