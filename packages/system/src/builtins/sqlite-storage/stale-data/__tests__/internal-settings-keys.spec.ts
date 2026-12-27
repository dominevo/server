/**
 * The device manager tells the stale-data audit that it named EVERY settings key it keeps
 * (planning#1668), so its list is held against the code: each key it writes is read off its sources.
 * Losing `nextDeviceId` alone would hand a new device the number of an existing one.
 *
 * Disarm: take a key out of `DEVICE_MANAGER_STORE_KEYS`, or write a new one, and a case fails.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { DeviceManagerAddon } from '../../../device-manager/device-manager.addon.js'
import { LocalAuthAddon } from '../../../local-auth/local-auth.addon.js'

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../device-manager')

/** Every node of every source of the device manager. */
function nodes(): readonly ts.Node[] {
  const walk = (node: ts.Node): readonly ts.Node[] => [node, ...node.getChildren().flatMap(walk)]
  return readdirSync(DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.includes('__tests__'))
    .flatMap((file) =>
      walk(
        ts.createSourceFile(
          file,
          readFileSync(path.join(DIR, file), 'utf8'),
          ts.ScriptTarget.Latest,
          true,
        ),
      ),
    )
}

/** The keys written through the settings store; one that cannot be read off is told as its text. */
function writtenKeys(): readonly string[] {
  const all = nodes()
  const constants = new Map(
    all
      .filter(ts.isVariableDeclaration)
      .flatMap(({ name, initializer }) =>
        initializer !== undefined && ts.isStringLiteral(initializer)
          ? [[name.getText(), initializer.text] as const]
          : [],
      ),
  )
  const keyOf = (property: ts.ObjectLiteralElementLike): string => {
    const { name } = property
    if (name === undefined) return property.getText()
    if (!ts.isComputedPropertyName(name)) return name.getText().replace(/^'|'$/g, '')
    return constants.get(name.expression.getText()) ?? name.getText()
  }
  return all
    .filter(ts.isCallExpression)
    .filter(
      ({ expression }) =>
        ts.isPropertyAccessExpression(expression) && expression.name.text === 'writeAddonStore',
    )
    .flatMap(({ arguments: [patch] }) =>
      patch !== undefined && ts.isObjectLiteralExpression(patch)
        ? patch.properties.map(keyOf)
        : [patch?.getText() ?? 'nothing'],
    )
}

describe('the settings keys the device manager keeps for itself', () => {
  it('names every key it writes, and says the list is complete', async () => {
    const { keys, complete } = await new DeviceManagerAddon().getDeclaredSettingsKeys()
    expect(complete).toBe(true)
    const written = writtenKeys()
    expect(written).toContain('nextDeviceId')
    expect(written).toContain('_deviceAliasBackfillVersion')
    expect(written.filter((key) => !keys.includes(key))).toEqual([])
  })

  it('an addon whose list is not checked does not say so', async () => {
    expect((await new LocalAuthAddon().getDeclaredSettingsKeys()).complete).toBe(false)
  })
})
