#!/usr/bin/env tsx
/**
 * Addon event payload guard (planning#855).
 *
 * An addon-declared event kind (`defineAddonEvents`) carries a payload that is
 * frozen into notification text, stored in the event ring and shown in the events
 * view. A payload key that names a secret would leak it to every one of those, so
 * a declared payload may not have a key with a segment naming a secret
 * (`isSecretPayloadKey`: whole camelCase / snake_case segments pass, secret, token,
 * key, cookie; `keyframe` is fine, `apiKey` is not).
 *
 * `parseAddonEventKinds` applies the same check on the hub; this guard refuses it
 * at commit time, where the author can still see why.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { isSecretPayloadKey } from '../packages/types/src/events/addon-event-kinds.ts'

const ROOT = join(import.meta.dirname, '..')
const SKIP = new Set(['node_modules', 'dist', '.git', '.claude', 'viewer'])

function* sourceFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) yield* sourceFiles(full)
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) yield full
  }
}

export interface PayloadKeyViolation {
  readonly file: string
  readonly kind: string
  readonly key: string
}

function propertyName(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined
}

/** Every property name written inside an expression (nested objects included). */
function keysWithin(node: ts.Node, into: string[]): void {
  if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
    const name = propertyName(node.name)
    if (name !== undefined) into.push(name)
  }
  ts.forEachChild(node, (child) => keysWithin(child, into))
}

export function violationsIn(file: string, text: string): PayloadKeyViolation[] {
  if (!text.includes('defineAddonEvents')) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: PayloadKeyViolation[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'defineAddonEvents'
    ) {
      const spec = node.arguments[0]
      if (spec !== undefined && ts.isObjectLiteralExpression(spec)) {
        for (const kindProp of spec.properties) {
          if (!ts.isPropertyAssignment(kindProp)) continue
          if (!ts.isObjectLiteralExpression(kindProp.initializer)) continue
          const kind = propertyName(kindProp.name) ?? '(computed)'
          for (const field of kindProp.initializer.properties) {
            if (!ts.isPropertyAssignment(field) || propertyName(field.name) !== 'payload') continue
            const keys: string[] = []
            keysWithin(field.initializer, keys)
            for (const key of keys) if (isSecretPayloadKey(key)) found.push({ file, kind, key })
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function main(): void {
  const violations: PayloadKeyViolation[] = []
  let scanned = 0
  for (const file of sourceFiles(ROOT)) {
    const text = readFileSync(file, 'utf8')
    if (!text.includes('defineAddonEvents')) continue
    scanned += 1
    violations.push(...violationsIn(relative(ROOT, file), text))
  }
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(
        `✗ ${v.file}: event "${v.kind}" declares a payload key "${v.key}" that names a secret`,
      )
    }
    console.error(
      'A payload is shown in notifications and the events view; never declare a secret key.',
    )
    process.exit(1)
  }
  console.log(`✔ addon event payloads: ${scanned} declaring file(s), no payload key names a secret`)
}

if (process.argv[1]?.endsWith('check-addon-event-payload-secrets.ts') === true) main()
