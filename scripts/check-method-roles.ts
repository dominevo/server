#!/usr/bin/env tsx
/**
 * Method roles (D1130): what each cap method is for a PERSON.
 *
 * `METHOD_ACCESS_MAP[path].role` is resolved from the cap definitions by
 * `resolveMethodRole` — the one source. This guard refuses:
 *   - a role outside `public | admin | device | baseline | feature`;
 *   - a `feature` role whose id no cap declares (`features:`), or a feature id
 *     declared twice across caps (planning#921);
 *   - a leftover `app` label: a method a person reaches is `baseline`,
 *     `device` or a declared feature, nothing else;
 *   - a credential / account / installation method a person could reach;
 *   - an actuation method (D403's list) a person could NOT reach;
 *   - an `auth: 'admin'` method whose role is neither `admin` nor a feature:
 *     the two declarations say different things about who calls it
 *     (planning#1761), unless it is listed in `ADMIN_AUTH_ROLE_EXCEPTIONS`;
 *   - a cap-level `role: 'baseline'` or `'device'` — it would hand a person
 *     every method of the cap at once; those are decided method by method;
 *   - any change against `scripts/method-role-baseline.json` that was not
 *     accepted with `--update` (the diff a reviewer reads, as for tiers).
 *
 * Not checked: that a feature's `app` is a declared app id. App ids live in
 * addon sources as constants (and `adminOnly` decides the default), so no
 * static read of them is robust; the runtime catalog (`permissions`) drops a
 * feature whose app root does not exist.
 *
 *   npx tsx scripts/check-method-roles.ts            # check
 *   npx tsx scripts/check-method-roles.ts --update   # accept current roles
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  ALL_CAPABILITY_DEFINITIONS,
  FEATURE_CATALOG,
  type FeatureCatalogDeclaration,
  METHOD_ACCESS_MAP,
  type MethodAccessRecord,
  METHOD_ROLES,
  type MethodRoleSource,
  resolveMethodRole,
} from '../packages/types/src/index.js'
import { ACTUATION_CAPS } from './lib/actuation-caps.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
const BASELINE_FILE = path.join(ROOT, 'scripts/method-role-baseline.json')

/** Never reachable by a person, whatever a label says. */
const ADMIN_ONLY: readonly RegExp[] = [
  // `getStatus` is the password-free status slice (camera-credentials.cap.ts).
  /^cameraCredentials\.(?!getStatus$)/,
  /^deviceCredentials\./,
  /^keychain\./,
  /^userManagement\./,
  /^deviceManager\.(loadConfig|persistConfig|updateConfig|loadRuntimeState|remove)$/,
  /^addons\.(install|uninstall|update)/,
  /^serverManagement\./,
  /^backup/,
]

export interface RoleViolation {
  readonly path: string
  readonly reason: string
}

/**
 * `auth: 'admin'` methods that keep a role other than `admin` or a feature,
 * path → why a person who is not an administrator has to reach it.
 */
const ADMIN_AUTH_ROLE_EXCEPTIONS: Readonly<Record<string, string>> = {}

/** The part of a capability definition the admin-tier rule reads. */
export interface AuthRoleCapability {
  readonly name: string
  readonly scope: MethodRoleSource['capScope']
  readonly role?: MethodRoleSource['capRole']
  readonly methods: Readonly<
    Record<
      string,
      { readonly auth: MethodRoleSource['auth']; readonly role?: MethodRoleSource['methodRole'] }
    >
  >
}

/** Read from the definitions, not the method table: `internal` methods are judged too. */
export function adminAuthRoleViolations(
  capabilities: readonly AuthRoleCapability[] = ALL_CAPABILITY_DEFINITIONS,
  exceptions: Readonly<Record<string, string>> = ADMIN_AUTH_ROLE_EXCEPTIONS,
): RoleViolation[] {
  const out: RoleViolation[] = []
  const used = new Set<string>()
  for (const cap of capabilities) {
    const capPath = cap.name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())
    for (const [name, method] of Object.entries(cap.methods)) {
      if (method.auth !== 'admin' && method.auth !== 'superAdmin') continue
      const { role } = resolveMethodRole({
        methodRole: method.role,
        capRole: cap.role,
        auth: method.auth,
        capScope: cap.scope,
      })
      if (role === 'admin' || role === 'feature') continue
      const methodPath = `${capPath}.${name}`
      if (methodPath in exceptions) used.add(methodPath)
      else out.push({ path: methodPath, reason: `auth '${method.auth}' method labelled '${role}'` })
    }
  }
  for (const path of Object.keys(exceptions)) {
    if (!used.has(path)) out.push({ path, reason: 'listed as an exception, but needs none' })
  }
  return out
}

/** What the guard judges: the method table and the declared features. */
export interface RoleGuardInput {
  readonly map: Readonly<Record<string, MethodAccessRecord>>
  readonly features: readonly FeatureCatalogDeclaration[]
}

function currentInput(): RoleGuardInput {
  return { map: METHOD_ACCESS_MAP, features: FEATURE_CATALOG }
}

export function roleViolations(input: RoleGuardInput = currentInput()): RoleViolation[] {
  const out: RoleViolation[] = []
  const roles: readonly string[] = METHOD_ROLES
  const declared = new Map<string, string>()
  for (const f of input.features) {
    const first = declared.get(f.id)
    if (first !== undefined) {
      out.push({
        path: f.capName,
        reason: `feature '${f.id}' is declared twice (also by '${first}') — an id is declared once`,
      })
    } else {
      declared.set(f.id, f.capName)
    }
  }
  for (const [p, rec] of Object.entries(input.map)) {
    const role = rec.role
    if (!roles.includes(role)) out.push({ path: p, reason: `unknown role '${role}'` })
    if (role === 'feature') {
      if (rec.featureId === null) {
        out.push({ path: p, reason: "role 'feature' names no feature id" })
      } else if (!declared.has(rec.featureId)) {
        out.push({
          path: p,
          reason: `names feature '${rec.featureId}', which no capability declares`,
        })
      }
    } else if (rec.featureId !== null) {
      out.push({ path: p, reason: `role '${role}' carries a feature id` })
    }
    if (role !== 'admin' && ADMIN_ONLY.some((re) => re.test(p))) {
      out.push({
        path: p,
        reason: `credential/administration method labelled '${role}'`,
      })
    }
    if (ACTUATION_CAPS.includes(rec.capName) && role !== 'device') {
      out.push({
        path: p,
        reason: `actuation method labelled '${role}' — a person with the device must operate it`,
      })
    }
  }
  for (const def of ALL_CAPABILITY_DEFINITIONS) {
    if (def.role === 'baseline' || def.role === 'device') {
      out.push({
        path: def.name,
        reason: `cap-level role '${def.role}' — label methods one by one`,
      })
    }
  }
  return out
}

function currentRoles(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of Object.keys(METHOD_ACCESS_MAP).sort()) {
    const rec = METHOD_ACCESS_MAP[p]
    if (rec !== undefined) out[p] = rec.featureId !== null ? `feature:${rec.featureId}` : rec.role
  }
  return out
}

function readBaseline(): Record<string, string> {
  if (!fs.existsSync(BASELINE_FILE)) return {}
  const raw: unknown = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'))
  const out: Record<string, string> = {}
  if (raw !== null && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') out[k] = v
  }
  return out
}

function main(): void {
  const violations = [...roleViolations(), ...adminAuthRoleViolations()]
  if (violations.length > 0) {
    console.error(`✖ method roles: ${violations.length} violation(s)`)
    for (const v of violations) console.error(`  • ${v.path}: ${v.reason}`)
    process.exit(1)
  }
  const current = currentRoles()
  if (process.argv.includes('--update')) {
    fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`)
    console.log(`✔ method-role baseline updated: ${Object.keys(current).length} methods`)
    return
  }
  const baseline = readBaseline()
  const drift: string[] = []
  for (const [p, role] of Object.entries(current)) {
    if (baseline[p] !== role) drift.push(`${p}: ${baseline[p] ?? '(new)'} → ${role}`)
  }
  for (const p of Object.keys(baseline)) if (!(p in current)) drift.push(`${p}: removed`)
  if (drift.length > 0) {
    console.error('✖ method-role drift — review each line:')
    for (const d of drift) console.error(`  • ${d}`)
    console.error('\n  If every line is intended: npx tsx scripts/check-method-roles.ts --update')
    process.exit(1)
  }
  const counts = new Map<string, number>()
  for (const role of Object.values(current)) counts.set(role, (counts.get(role) ?? 0) + 1)
  const summary = [...counts.entries()]
    .sort()
    .map(([r, n]) => `${r} ${n}`)
    .join(', ')
  console.log(`✔ method roles: ${Object.keys(current).length} methods (${summary})`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
