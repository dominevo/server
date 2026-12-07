import type { TFunction } from 'i18next'

/** Stable hub codes (D863 catalog) the user-management forms name in their own words. */
const CODE_KEYS: Readonly<Record<string, readonly [key: string, fallback: string]>> = {
  'auth.password-incorrect': [
    'admin.system.users.errPasswordIncorrect',
    'Your password is incorrect.',
  ],
  'system.user-break-glass-target-ineligible': [
    'admin.system.users.errTargetIneligible',
    'This user cannot hold the emergency role: it must be an enabled administrator with a password.',
  ],
  'system.user-username-invalid': [
    'admin.system.users.errUsernameInvalid',
    'This username is not valid.',
  ],
  'system.user-exists': ['admin.system.users.errUsernameTaken', 'This username is already taken.'],
}

function readField(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

/** The operator-facing text of a failed user-management call: the known codes, else the hub's message. */
export function userErrorText(err: unknown, t: TFunction): string {
  const code = readField(readField(readField(err, 'data'), 'i18n'), 'code')
  const known = typeof code === 'string' ? CODE_KEYS[code] : undefined
  if (known !== undefined) return t(known[0], known[1])
  return err instanceof Error
    ? err.message
    : t('admin.system.users.genericError', 'Something went wrong')
}
