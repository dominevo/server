#!/usr/bin/env tsx
/**
 * Every authenticated call goes through the ONE verifier and the ONE matcher
 * (D892, planning#857).
 *
 * Two raw routes used to verify the session JWT themselves and read its
 * `isAdmin` claim: a minted admin credential was refused there, and an admin
 * demoted after login stayed an admin until the 2 h access token expired. The
 * health, cookie, embed and consent surfaces asked "is this a session-grade
 * JWT" the same way. They now ask `createCredentialVerifier` for a Principal
 * and read it (`interactive`, `scopes`) through `authorize()` (`packages/system/src/auth/authorize.ts`).
 *
 * This guard keeps the old shape out of `server/backend/src`:
 *   - a call of `verifyToken(` (the raw session-family JWT verify);
 *   - `jwt.verify(` / an import of `jsonwebtoken`;
 *   - a read of `.isAdmin` on a JWT's claims (`payload`, `claims`, `decoded`,
 *     `jwt`) — a Principal's own `isAdmin` is derived from its scopes.
 *
 * ALLOWED files, each with its reason, are the verifier itself, its wiring,
 * and the two flows that MINT a session from a cookie (they copy claims into
 * the new session; they decide nothing about access).
 *
 * The matchers themselves live in ONE file (D1118, planning#857 P1):
 * `packages/system/src/auth/authorize.ts` exports `authorize(principal, target)`.
 * The old matcher names (`authorizeProcedure`, `authorizeAddonRoute`,
 * `authorizeHubAdminRoute`, `authorizeCustomAction`, `passesAdminTier`,
 * `viewerPassesAdminTier`) and `scopesGrantAdmin` / `isAdminScopeSet` (the admin-scope test, and its former
 * alias) are refused outside it, in every workspace package: a call site asks
 * `authorize(…, { kind: 'admin-scope' })`, it never re-derives a decision from
 * scopes. No file is allowlisted for them.
 *
 * Scope: runtime source of `server/backend/src`, without specs, `__tests__`
 * and generated code. Comment-only lines are skipped. Textual.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The file and why it may touch a raw JWT. */
export const ALLOWED: Readonly<Record<string, string>> = {
  'server/backend/src/core/auth/auth.service.ts':
    'the verifier of record: signs and verifies the hub JWTs',
  'server/backend/src/auth/credential-verifier.ts': 'the ONE verifier: JWT in, Principal out',
  'server/backend/src/api/trpc/trpc.context.ts': 'wires AuthService into the ONE verifier',
  'server/backend/src/api/upload-auth.ts': 'names the structural slice the verifier wiring needs',
  'server/backend/src/auth/hub-sessions.ts': 'the session-liveness check the verifier calls',
  'server/backend/src/auth/sso-finish-deps.ts':
    'session MINT: reads the sign-in cookie to link an identity',
  'server/backend/src/api/core/auth.router.ts':
    'session MINT: auth.exchangeSession copies the cookie session into a new one',
}

const RAW_VERIFY = /\bverifyToken\s*\(|\bjwt\.verify\s*\(|from\s+['"]jsonwebtoken['"]/
const CLAIM_ADMIN = /\b(?:payload|claims|decoded|jwt)\??\.isAdmin\b/

/** The one file that may name the matchers. */
export const AUTHORIZE_FILE = 'packages/system/src/auth/authorize.ts'

/** Names that were a matcher of their own before `authorize` (D1118), and the admin-scope test. */
const OLD_MATCHER =
  /\b(?:authorizeProcedure|authorizeAddonRoute|authorizeHubAdminRoute|authorizeCustomAction|passesAdminTier|viewerPassesAdminTier|scopesGrantAdmin|isAdminScopeSet)\b/

const SKIP_DIRS = new Set([
  'dist',
  'node_modules',
  '.git',
  'coverage',
  'generated',
  '__tests__',
  '__mocks__',
])
const SOURCE_RE = /\.(?:ts|tsx|mts|cts)$/
const NON_RUNTIME_RE = /\.(?:spec|test|d)\.(?:ts|tsx|mts|cts)$/

function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (SOURCE_RE.test(name) && !NON_RUNTIME_RE.test(name)) out.push(full)
  }
}

function isCommentLine(text: string): boolean {
  const t = text.trimStart()
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')
}

export interface SingleVerifierFinding {
  readonly file: string
  readonly line: number
  readonly text: string
}

export function findRawAuthReads(
  files: readonly { readonly rel: string; readonly content: string }[],
): SingleVerifierFinding[] {
  const findings: SingleVerifierFinding[] = []
  for (const { rel, content } of files) {
    if (rel === AUTHORIZE_FILE) continue
    const rawChecked = rel.startsWith('server/backend/src/') && !(rel in ALLOWED)
    for (const [i, text] of content.split('\n').entries()) {
      if (isCommentLine(text)) continue
      if (
        OLD_MATCHER.test(text) ||
        (rawChecked && (RAW_VERIFY.test(text) || CLAIM_ADMIN.test(text)))
      ) {
        findings.push({ file: rel, line: i + 1, text: text.trim() })
      }
    }
  }
  return findings
}

function main(): void {
  const paths: string[] = []
  walk(path.join(ROOT, 'server/backend/src'), paths)
  for (const pkg of readdirSync(path.join(ROOT, 'packages'))) {
    walk(path.join(ROOT, 'packages', pkg, 'src'), paths)
  }
  const files = paths.map((p) => ({
    rel: path.relative(ROOT, p).split(path.sep).join('/'),
    content: readFileSync(p, 'utf-8'),
  }))
  const findings = findRawAuthReads(files)
  if (findings.length === 0) {
    console.log(
      `check-auth-single-verifier: ${files.length} runtime files, no raw JWT verify and no matcher outside authorize.ts`,
    )
    return
  }
  console.error(
    'check-auth-single-verifier: authenticate through the ONE verifier (createCredentialVerifier / ' +
      'hubCredentialVerifier) and decide through authorize() (packages/system/src/auth/authorize.ts) — never verifyToken / ' +
      'jwt.verify / a JWT claim `.isAdmin` / a matcher named before authorize():',
  )
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.text}`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
