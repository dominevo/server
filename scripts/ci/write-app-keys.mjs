#!/usr/bin/env node
/**
 * write-app-keys — put the application's own keys into the built packages that carry them, at publish
 * time. Run from the repository root after the build and before the output comparison.
 *
 * Reads the secret from its own environment and writes `dist/app-keys.json`. The value is never
 * printed, and the file is never committed (`dist/` is ignored). Publishing the package without the
 * secret fails; a dry run publishes nothing and only says so.
 *
 * Env: PUBLISH_PACKAGES (comma-separated package dirs), OPENSUBTITLES_APP_KEY, DRY_RUN.
 */
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const PACKAGE = 'packages/addon-media-library'
const SECRET = 'OPENSUBTITLES_APP_KEY'

function main(env) {
  const published = (env['PUBLISH_PACKAGES'] ?? '').split(',').map((name) => name.trim())
  if (!published.includes(PACKAGE)) {
    console.log(`write-app-keys: ${PACKAGE} is not published, nothing to write`)
    return 0
  }
  const key = (env[SECRET] ?? '').trim()
  if (key === '') {
    if (env['DRY_RUN'] === 'true') {
      console.log(`write-app-keys: ${SECRET} is not set: a real publish of ${PACKAGE} would fail`)
      return 0
    }
    console.error(
      `::error::write-app-keys: ${SECRET} is not set, and ${PACKAGE} cannot be published without it (add the repository secret)`,
    )
    return 1
  }
  const dist = join(PACKAGE, 'dist')
  if (!existsSync(dist)) {
    console.error(`::error::write-app-keys: ${dist} does not exist: build the package first`)
    return 1
  }
  writeFileSync(join(dist, 'app-keys.json'), `${JSON.stringify({ opensubtitles: key })}\n`)
  console.log(`write-app-keys: wrote ${dist}/app-keys.json`)
  return 0
}

process.exitCode = main(process.env)
