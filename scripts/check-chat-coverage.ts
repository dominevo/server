#!/usr/bin/env tsx
/**
 * Every capability a device can have is decided about for the Chat: it reads it, may propose a change,
 * leaves it out on purpose with a reason, or it is not there yet (`scripts/lib/chat-coverage.ts`). The
 * list is checked against the functions that exist and the states they read, both ways. The page is
 * `docs/reference/assistant.md`.
 *
 * Usage: npx tsx scripts/check-chat-coverage.ts
 */
import { DEVICE_COVERAGE, HOME_COVERAGE } from './lib/chat-coverage.js'
import { chatCoverageFacts } from './lib/chat-coverage-facts.js'
import { coverageProblems } from './lib/chat-coverage-page.js'

const problems = coverageProblems(DEVICE_COVERAGE, HOME_COVERAGE, chatCoverageFacts())
if (problems.length > 0) {
  console.error('✖ chat coverage: scripts/lib/chat-coverage.ts does not say what the Chat covers')
  for (const problem of problems) console.error(`  • ${problem}`)
  console.error('\n  Add or correct the entry, then: npm run docs:generate')
  process.exit(1)
}
console.log(`✔ chat coverage: ${Object.keys(DEVICE_COVERAGE).length} capabilities decided`)
