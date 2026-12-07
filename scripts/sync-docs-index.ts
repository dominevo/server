#!/usr/bin/env tsx
/**
 * Refreshes the docs-index snapshot the CLI bundles (D1077 pattern) from a docs
 * checkout's `public/docs-index/v1/index.json`. The snapshot keeps titles,
 * descriptions and headings only: the full index with section text is several
 * MB, and `docs_read` takes the text from the live site. Never edited by hand.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DocsIndexSchema, type DocsIndex } from '../packages/cli/src/docs-index/schema.ts'
import { DOCS_SNAPSHOT_MAX_BYTES } from '../packages/cli/src/docs-index/provider.ts'
import { docsCheckout } from './onboarding-manifest-paths.ts'
import { SNAPSHOT_PATH } from './onboarding-manifest-paths.ts'

const DOCS_INDEX_RELATIVE = 'public/docs-index/v1/index.json'
const OUT = SNAPSHOT_PATH.replace(
  'onboarding/manifest.snapshot.json',
  'docs-index/docs-index.snapshot.json',
)

const docs = docsCheckout()
if (docs === null) {
  process.stderr.write(
    'sync-docs-index: no docs checkout — set DOMINEVO_DOCS_DIR to the docs repository.\n',
  )
  process.exit(1)
}
const source = join(docs, DOCS_INDEX_RELATIVE)
if (!existsSync(source)) {
  process.stderr.write(
    `sync-docs-index: ${source} does not exist — run \`npm run gen:docs-index\` there.\n`,
  )
  process.exit(1)
}
const full = DocsIndexSchema.parse(JSON.parse(readFileSync(source, 'utf8')))
const outline: DocsIndex = { ...full, pages: full.pages.map((p) => ({ ...p, sections: [] })) }
const body = `${JSON.stringify(outline)}\n`
if (body.length > DOCS_SNAPSHOT_MAX_BYTES) {
  process.stderr.write(
    `sync-docs-index: the outline is ${String(body.length)} bytes, over ${String(DOCS_SNAPSHOT_MAX_BYTES)}.\n`,
  )
  process.exit(1)
}
writeFileSync(OUT, body)
process.stdout.write(
  `sync-docs-index: ${OUT} <- ${source} (${String(outline.pages.length)} pages, ${String(body.length)} bytes)\n`,
)
