/** What the front door itself answers a change with, in the person's language. */
import type { AppRuleRefusalCode, Locale, RuleChangeResult } from '@dominevo/types'
import { serverText } from '../shared/server-text.js'

export type Refused = Extract<RuleChangeResult, { status: 'refused' }>
export type Invalid = Extract<RuleChangeResult, { status: 'invalid' }>

export type NotFound = Extract<RuleChangeResult, { status: 'not-found' }>

export const NOT_FOUND: NotFound = { status: 'not-found' }

export function appRuleText(locale: Locale | undefined, code: AppRuleRefusalCode): string {
  return serverText(locale ?? 'en', `app-rules.refused.${code}`)
}

export function refused(
  code: AppRuleRefusalCode,
  locale: Locale | undefined,
  deviceIds?: readonly number[],
): Refused {
  return {
    status: 'refused',
    code,
    message: appRuleText(locale, code),
    ...(deviceIds !== undefined ? { deviceIds: [...deviceIds] } : {}),
  }
}

export function invalidDevices(fields: readonly string[], locale: Locale | undefined): Invalid {
  const message = serverText(locale ?? 'en', 'app-rules.invalid-device')
  return { status: 'invalid', issues: fields.map((path) => ({ path, message })) }
}
