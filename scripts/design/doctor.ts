#!/usr/bin/env tsx
/** `npm run design:doctor`: re-run the setup checks. Reads only, writes nothing. */
import { formatChecks, runChecks } from './checks.js'
import { designConfigPath, loadDesignConfig } from './config.js'
import { realProbes } from './probes.js'

const file = designConfigPath()
const loaded = loadDesignConfig(file)
if (!loaded.ok) {
  process.stderr.write(`design:doctor: ${loaded.error}\n`)
  process.exit(1)
}
const results = runChecks(loaded.value, realProbes())
process.stdout.write(`design config: ${file}\n${formatChecks(results)}\n`)
process.exit(results.every((r) => r.ok) ? 0 : 1)
