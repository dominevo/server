#!/usr/bin/env tsx
/**
 * An error a person reads carries a code the hub can translate (D863, D1110).
 *
 * Refused above the pin: a `TRPCError` with a literal message anywhere, and a
 * literal `Error` constructed in a tRPC router file. Use `userError` /
 * `trpcUserError` with a code from the catalog. An invariant no operator is
 * meant to act on is marked on its line, or the line above:
 *
 *     // i18n-internal: <reason>
 *
 * Not fenced: a literal `Error` thrown from a cap provider method. Telling
 * those from internal throws needs the call graph, so `--report` prints the
 * upper bound (every literal `Error` in the product source) per package and
 * exits 0.
 *
 * The count is pinned per package and may only shrink
 * (`scripts/i18n/baselines/check-user-error-coded.json`).
 *
 *   npx tsx scripts/check-user-error-coded.ts            # judge the tree
 *   npx tsx scripts/check-user-error-coded.ts --update   # lower the pin after a migration
 *   npx tsx scripts/check-user-error-coded.ts --report   # the upper bound, per package
 */
import { isEntryPoint, productSources, REPO_ROOT, runFence } from './i18n/lib/fence-runner.ts'
import { findUncodedErrors } from './i18n/lib/text-fences.ts'
import { countByBucket } from './i18n/lib/ratchet.ts'

function main(): void {
  const argv = process.argv.slice(2)
  if (argv.includes('--report')) {
    const wide = countByBucket(
      findUncodedErrors(productSources(REPO_ROOT), true).map((f) => f.bucket),
    )
    for (const [bucket, n] of [...wide].toSorted((a, b) => b[1] - a[1])) {
      console.log(`${String(n).padStart(5)}  ${bucket}`)
    }
    process.exit(0)
  }
  process.exit(
    runFence(
      {
        name: 'check-user-error-coded',
        rule: 'an English-only error message; throw userError / trpcUserError with a catalog code, or mark it // i18n-internal: <reason>:',
        findings: findUncodedErrors(productSources(REPO_ROOT)),
      },
      argv,
    ),
  )
}

if (isEntryPoint(import.meta.url)) main()
