#!/usr/bin/env tsx
/**
 * Integration-hub link guard — **`lib/integration-hub-url.ts` is the only place
 * a link into an integration page is spelled.**
 *
 * ## The failure this catches
 *
 * Every page built on `<IntegrationHub>` reads `?integration=<addonId>` and
 * `?section=<id>` (D774). A link that spells the query itself — a raw
 * `"/system/network?tab=remote-access&integration=…"` in a component, a
 * notification or a docs-driven redirect — keeps working until the day a
 * parameter or a hosting tab is renamed, and then opens the default
 * integration with no error anywhere: the operator reads Alexa's settings under
 * a link that promised HomeKit's. The builder (`integrationHubHref`) is the one
 * spelling, and the page registry it reads is checked against what actually
 * routes.
 *
 * ## What it checks
 *
 *  1. No source file under `packages/addon-admin-ui/src` other than the builder
 *     contains a string or template literal with `integration=` or `section=`.
 *  2. Every page in `INTEGRATION_HUB_PAGES` names a path `App.tsx` routes.
 *  3. Every page with a `tab` names a hosting `AdminTabs` entry, and that entry
 *     takes its id FROM the registry (`id: INTEGRATION_HUB_PAGES.<page>.tab`)
 *     and drops the hub's params when left (`ownedParams:
 *     INTEGRATION_HUB_OWNED_PARAMS`).
 *
 * Specs are exempt — they assert on URLs by design.
 *
 * Usage: tsx scripts/check-integration-hub-links.ts
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

import { INTEGRATION_HUB_PAGES } from '../packages/addon-admin-ui/src/lib/integration-hub-url'

const ROOT = path.resolve(import.meta.dirname, '..')
const ADMIN_SRC = path.join(ROOT, 'packages/addon-admin-ui/src')
const BUILDER = 'packages/addon-admin-ui/src/lib/integration-hub-url.ts'
const APP = path.join(ADMIN_SRC, 'App.tsx')

/**
 * The file hosting each page's strip, and which registry field (`tab`: an `AdminTabs` id,
 * `view`: an `AdminViewSwitch` id) it must read its id from. A page with both lists both.
 */
interface Host {
  readonly file: string
  readonly field: 'tab' | 'view'
}
const HOSTS: Readonly<Record<string, readonly Host[]>> = {
  remoteAccess: [{ file: 'pages/system/Network.tsx', field: 'tab' }],
  mesh: [{ file: 'pages/system/Network.tsx', field: 'tab' }],
  turn: [{ file: 'pages/system/Network.tsx', field: 'tab' }],
  authentication: [{ file: 'pages/system/Identity.tsx', field: 'tab' }],
  access: [{ file: 'pages/system/Identity.tsx', field: 'tab' }],
  connectivity: [{ file: 'pages/Integrations.tsx', field: 'tab' }],
  logging: [
    { file: 'pages/system/Diagnostics.tsx', field: 'tab' },
    { file: 'pages/system/Logs.tsx', field: 'view' },
  ],
}

/** A quoted or template literal that spells one of the hub's params. */
const SPELLED_PARAM = /(['"`])[^'"`\n]*[?&](integration|section)=/

const rel = (file: string): string => path.relative(ROOT, file).split(path.sep).join('/')

function walk(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      walk(full, out)
    } else if (/\.tsx?$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name)) {
      out.push(full)
    }
  }
}

function main(): void {
  const problems: string[] = []

  const files: string[] = []
  walk(ADMIN_SRC, files)
  for (const file of files) {
    if (rel(file) === BUILDER) continue
    fs.readFileSync(file, 'utf-8')
      .split('\n')
      .forEach((line, i) => {
        const trimmed = line.trimStart()
        if (trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('//')) return
        if (SPELLED_PARAM.test(line)) {
          problems.push(
            `${rel(file)}:${i + 1} spells an integration-hub param — use integrationHubHref()`,
          )
        }
      })
  }

  const app = fs.readFileSync(APP, 'utf-8')
  for (const [page, entry] of Object.entries(INTEGRATION_HUB_PAGES)) {
    const { path: route, tab } = entry
    if (!app.includes(`path="${route}"`)) {
      problems.push(`INTEGRATION_HUB_PAGES.${page}: App.tsx routes no "${route}"`)
    }
    if (tab === null) continue
    const hosts = HOSTS[page]
    if (hosts === undefined) {
      problems.push(`INTEGRATION_HUB_PAGES.${page}: no hosting page known — add it to HOSTS`)
      continue
    }
    for (const { file, field } of hosts) {
      const marker = `id: INTEGRATION_HUB_PAGES.${page}.${field}`
      const source = fs.readFileSync(path.join(ADMIN_SRC, file), 'utf-8')
      if (!source.includes(marker)) {
        problems.push(`${file}: the "${page}" ${field} must take its id from ${marker.slice(4)}`)
      }
      // The hub's params are dropped when the operator leaves the integration page itself:
      // the innermost strip (the one hosting the page's body) declares them.
      const innermost = field === 'view' || hosts.length === 1
      if (!innermost) continue
      const owned = source.split(marker)[1]?.split('}')[0] ?? ''
      if (
        !owned.includes('ownedParams: INTEGRATION_HUB_OWNED_PARAMS') &&
        !/ownedParams: \[[^\]]*\.\.\.INTEGRATION_HUB_OWNED_PARAMS/.test(owned)
      ) {
        problems.push(
          `${file}: the "${page}" ${field} must declare ownedParams: INTEGRATION_HUB_OWNED_PARAMS`,
        )
      }
    }
  }

  if (problems.length > 0) {
    console.error(`check-integration-hub-links: ${problems.length} problem(s)`)
    for (const p of problems) console.error(`  ${p}`)
    process.exit(1)
  }
  console.log(
    `check-integration-hub-links: OK (${files.length} files, ${Object.keys(INTEGRATION_HUB_PAGES).length} pages)`,
  )
}

main()
