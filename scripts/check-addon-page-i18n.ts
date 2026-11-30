#!/usr/bin/env tsx
/**
 * An addon page speaks the operator's language (D863, D1111).
 *
 * Visible text in an addon package's `.tsx` that does not go through a
 * translation call, counted per package. The scanner is the admin one
 * (`scripts/i18n/find-untranslated-admin.ts`), which also honours its
 * `i18n-ignore` comments.
 *
 * The count is pinned per package and may only shrink
 * (`scripts/i18n/baselines/check-addon-page-i18n.json`).
 *
 *   npx tsx scripts/check-addon-page-i18n.ts            # judge the tree
 *   npx tsx scripts/check-addon-page-i18n.ts --update   # lower the pin after a migration
 */
import { isEntryPoint, productSources, REPO_ROOT, runFence } from './i18n/lib/fence-runner.ts'
import { findAddonPageText } from './i18n/lib/text-fences.ts'

function main(): void {
  const argv = process.argv.slice(2)
  process.exit(
    runFence(
      {
        name: 'check-addon-page-i18n',
        rule: 'visible text in an addon page that is not translated; route it through the page translation call:',
        findings: findAddonPageText(productSources(REPO_ROOT)),
      },
      argv,
    ),
  )
}

if (isEntryPoint(import.meta.url)) main()
