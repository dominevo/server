#!/usr/bin/env node
/**
 * Builds `dominevo-alexa-lambda.zip` from `lambda-template/`.
 *
 * The file list is explicit and derived from the folder: every `.js` and every
 * `.json` beside `index.js` (the template has no sub-folders to ship and no
 * `node_modules`). A spec walks the `require('./…')` graph from `index.js` and
 * fails when this list misses a file the handler loads at cold start.
 *
 *   npm run build:lambda -w packages/addon-export-alexa
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BUNDLE_EXTENSIONS = ['.js', '.json']

/** The files the zip carries, sorted, relative to the template folder. */
export function lambdaBundleFiles(templateDir) {
  return readdirSync(templateDir, { withFileTypes: true })
    .filter((e) => e.isFile() && BUNDLE_EXTENSIONS.some((x) => e.name.endsWith(x)))
    .map((e) => e.name)
    .sort()
}

function main() {
  const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')
  const templateDir = join(packageDir, 'lambda-template')
  const zipPath = join(packageDir, 'dominevo-alexa-lambda.zip')
  const files = lambdaBundleFiles(templateDir)
  rmSync(zipPath, { force: true })
  execFileSync('zip', ['-j', zipPath, ...files.map((f) => join(templateDir, f))], {
    stdio: 'inherit',
  })
  console.log(`wrote ${zipPath} (${files.length} files)`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
