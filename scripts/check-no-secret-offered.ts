#!/usr/bin/env tsx
/**
 * No status field that looks like a credential is OFFERED (planning#765).
 *
 * `enumerateSchemaFields` offers every single-value field of a capability status to conditions,
 * computed values and automations. Whoever may name a field and compare it reads it: "contains"
 * answered yes or no gives a password letter by letter. So a `token: z.string()` added to a status
 * tomorrow would be open to everybody who sees the device.
 *
 * A field declared `.meta({ secret: true })` is not offered. This reads what the real capabilities
 * offer and fails on a text (or a numeric PIN) whose NAME says credential. The name only finds
 * candidates for a human; it decides nothing at runtime.
 *
 * Usage: npx tsx scripts/check-no-secret-offered.ts
 */
import type { z } from 'zod'
import { ALL_CAPABILITY_DEFINITIONS } from '../packages/types/src/index.ts'
import {
  enumerateItemArrayFields,
  enumerateSchemaFields,
  type WireableField,
} from '../packages/types/src/device/schema-fields.ts'
import { CREDENTIAL_NAME } from './check-secret-fields-declared.ts'

/** `cap.path` of an offered field that is no credential -> why. It only shrinks. */
export const ALLOWLIST: ReadonlyMap<string, string> = new Map()

const SHORT_NAME = /^(psw|pswd|pwd|pass|passcode|otp)$/i
const NUMERIC_CODE = /^(pin|pin_?code|passcode|otp)$/i

export interface StatusOwner {
  readonly name: string
  readonly status?:
    | {
        readonly schema?: z.ZodType | undefined
        readonly itemArray?:
          | { readonly keyField: string; readonly itemSchema: z.ZodType }
          | undefined
      }
    | undefined
}

function looksSecret({ path, kind }: WireableField): boolean {
  const names = path.split('.')
  if (kind === 'number') return NUMERIC_CODE.test(names.at(-1) ?? '')
  if (kind !== 'string' && kind !== 'union') return false
  return names.some((name) => CREDENTIAL_NAME.test(name) || SHORT_NAME.test(name))
}

const fieldsOf = ({ status }: StatusOwner): readonly WireableField[] =>
  status?.schema === undefined
    ? []
    : [
        ...enumerateSchemaFields(status.schema),
        ...(status.itemArray === undefined ? [] : enumerateItemArrayFields(status.itemArray)),
      ]

export function offeredSecrets(caps: readonly StatusOwner[]): readonly string[] {
  return caps.flatMap((cap) =>
    fieldsOf(cap)
      .filter(looksSecret)
      .map(({ path }) => `${cap.name}.${path}`),
  )
}

export interface OfferedSecretsResult {
  readonly found: readonly string[]
  /** Exceptions nothing needs any more: to be removed. */
  readonly stale: readonly string[]
}

export function evaluate(
  offered: readonly string[],
  allowlist: ReadonlyMap<string, string> = ALLOWLIST,
): OfferedSecretsResult {
  return {
    found: offered.filter((id) => !allowlist.has(id)),
    stale: [...allowlist.keys()].filter((id) => !offered.includes(id)),
  }
}

export function scanCapabilities(): {
  readonly fields: number
  readonly result: OfferedSecretsResult
} {
  const caps: readonly StatusOwner[] = ALL_CAPABILITY_DEFINITIONS
  return {
    fields: caps.flatMap(fieldsOf).length,
    result: evaluate(offeredSecrets(caps)),
  }
}

function main(): void {
  const { fields, result } = scanCapabilities()
  if (fields === 0) throw new Error('no offered field was found: the scan is broken')
  if (result.found.length === 0 && result.stale.length === 0) {
    console.log(`✔ none of the ${fields} offered status fields looks like a credential`)
    return
  }
  for (const id of result.found) console.error(`✘ ${id} looks like a credential and is offered`)
  for (const id of result.stale) console.error(`✘ stale allowlist entry (remove it): ${id}`)
  console.error('\nDeclare it `.meta({ secret: true })`, or keep it out of the status.')
  process.exit(1)
}

if (process.argv[1]?.endsWith('check-no-secret-offered.ts')) main()
