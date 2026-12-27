#!/usr/bin/env tsx
/**
 * GUARD: only the `services` door reads `service-source` (D1286).
 *
 * A source answers for whom it is told to, and trusts whoever asks: the door is where the feature
 * and the owner of an item are checked, and where an answer about something else is thrown away.
 * A second reader would look right, work for an administrator, and show one person's places to
 * another. The rules live in `service-source-reader-guard.ts`, proved by
 * `scripts/__tests__/check-service-source-one-reader.spec.ts`.
 *
 * Usage: npx tsx scripts/check-service-source-one-reader.ts
 */
import { collectSourceFiles, serviceSourceFailures } from './service-source-reader-guard.ts'

function main(): void {
  const files = collectSourceFiles()
  const failures = serviceSourceFailures(files)
  if (failures.length > 0) {
    console.error('check-service-source-one-reader: FAILED\n')
    for (const failure of failures) console.error(`  - ${failure}`)
    process.exit(1)
  }
  console.log(`check-service-source-one-reader: OK — ${files.length} source files, one reader`)
}

main()
