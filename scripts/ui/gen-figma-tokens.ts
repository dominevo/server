#!/usr/bin/env tsx
/**
 * Writes `docs/design/figma-tokens.json`, the ui-library theme as W3C Design
 * Tokens for Tokens Studio / Figma Variables (see `lib/figma-tokens.ts`).
 *
 *   npx tsx scripts/ui/gen-figma-tokens.ts           write
 *   npx tsx scripts/ui/gen-figma-tokens.ts --check   fail when stale (docs:check)
 *
 * The pre-commit hook regenerates it when the theme is staged.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { FIGMA_TOKENS_PATH, regenerateFigmaTokens } from './lib/figma-tokens.js'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

function main(): void {
  const next = regenerateFigmaTokens(ROOT)
  if (process.argv.includes('--check')) {
    if (next.current !== next.text) {
      console.error(
        `✘ ${FIGMA_TOKENS_PATH} is stale — run \`npm run ui:tokens:figma\` and commit it`,
      )
      process.exit(1)
    }
    console.log(`  ✔ ${FIGMA_TOKENS_PATH} is current`)
    return
  }
  if (next.current !== next.text) {
    fs.mkdirSync(path.dirname(path.join(ROOT, FIGMA_TOKENS_PATH)), { recursive: true })
    fs.writeFileSync(path.join(ROOT, FIGMA_TOKENS_PATH), next.text)
  }
  console.log(`figma tokens → ${FIGMA_TOKENS_PATH} (viewer tokens ${next.viewerSource})`)
}

main()
