#!/usr/bin/env tsx
/**
 * A second language is catalog data, not source (D1111, D1112).
 *
 * Counted per package: an `{ en: '…', it: '…' }` literal anywhere in the
 * product source, and a vocabulary `t('English', 'Italiano')` call in
 * `packages/types`. Each one is a place a third language cannot reach without
 * a code change.
 *
 * The count is pinned per package and may only shrink
 * (`scripts/i18n/baselines/check-no-inline-l10n.json`).
 *
 *   npx tsx scripts/check-no-inline-l10n.ts            # judge the tree
 *   npx tsx scripts/check-no-inline-l10n.ts --update   # lower the pin after a migration
 */
import { isEntryPoint, productSources, REPO_ROOT, runFence } from './i18n/lib/fence-runner.ts'
import { findInlineL10n } from './i18n/lib/text-fences.ts'

function main(): void {
  const argv = process.argv.slice(2)
  process.exit(
    runFence(
      {
        name: 'check-no-inline-l10n',
        rule: 'a text spelled in two languages in source; keep the English and move the translation to the package catalog:',
        findings: findInlineL10n(productSources(REPO_ROOT)),
      },
      argv,
    ),
  )
}

if (isEntryPoint(import.meta.url)) main()
