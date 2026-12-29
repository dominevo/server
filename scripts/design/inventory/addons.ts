/** What the addons bring to the interface: pages, widgets, and the schemas of their settings forms. */
import ts from 'typescript'
import type { SourceProject } from './project.js'
import { nameText, propertyOf, textOf } from './scope.js'
import { placeOf, type UnknownFact } from './surfaces.js'
import type { Words } from './words.js'

export interface AddonPage {
  readonly addon: string
  readonly path: string
  readonly label: string
  readonly manifest: string
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const listIn = (value: unknown, name: string): readonly unknown[] => {
  const list = isRecord(value) ? value[name] : undefined
  return Array.isArray(list) ? list : []
}

const textIn = (value: unknown, name: string): string | null => {
  const text = isRecord(value) ? value[name] : undefined
  return typeof text === 'string' ? text : null
}

/** The pages a `package.json` declares for its addons. */
export function pagesIn(manifest: unknown, file: string): readonly AddonPage[] {
  const addons = listIn(isRecord(manifest) ? manifest['dominevo'] : undefined, 'addons')
  return addons.flatMap((addon) =>
    listIn(addon, 'pages').flatMap((page): readonly AddonPage[] => {
      const [id, path, label] = [textIn(addon, 'id'), textIn(page, 'path'), textIn(page, 'label')]
      return id === null || path === null
        ? []
        : [{ addon: id, path, label: label ?? path, manifest: file }]
    }),
  )
}

/** `exposes: { './page': './src/page.tsx' }` in the build of an addon. */
export function exposedFile(source: ts.SourceFile, name: string): string | null {
  let found: string | null = null
  const look = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && nameText(node.name) === name) {
      if (ts.isStringLiteral(node.initializer)) found = node.initializer.text.replace(/^\.\//, '')
    }
    if (found === null) ts.forEachChild(node, look)
  }
  look(source)
  return found
}

export interface FoundWidget {
  readonly id: string
  readonly name: string | null
  readonly can: string | null
  readonly node: ts.Node
}

/** What an addon says about its widgets: objects with a `stableId` and the places they fit in. */
export function widgetsIn(
  project: SourceProject,
  words: Words,
  source: ts.SourceFile,
): readonly FoundWidget[] {
  const found: FoundWidget[] = []
  const say = (node: ts.ObjectLiteralExpression, name: string): string | null => {
    const value = propertyOf(node, name)
    return value === null ? null : (words.said(value)?.text ?? null)
  }
  const look = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node) && propertyOf(node, 'hosts') !== null) {
      const stable = propertyOf(node, 'stableId')
      const id = stable === null ? null : textOf(project, stable)
      if (id !== null) {
        found.push({ id, name: say(node, 'label'), can: say(node, 'description'), node })
        return
      }
    }
    ts.forEachChild(node, look)
  }
  look(source)
  return found
}

export interface Registered {
  readonly id: string
  readonly component: ts.Expression
}

export interface Registry {
  readonly registered: readonly Registered[]
  /** What is not written out there: said, or its widgets would be missing and nobody would know. */
  readonly unread: readonly UnknownFact[]
}

/** `{ 'zone-editor': ZoneEditor }`, or with the component in a property of each. */
export function registeredIn(project: SourceProject, file: string, name: string): Registry {
  const node = project.lookup(file, name)?.node ?? null
  if (node === null || !ts.isObjectLiteralExpression(node)) {
    const where = node === null ? { file, line: 1 } : placeOf(node)
    const what = 'a list of widgets that cannot be read'
    return { registered: [], unread: [{ owner: name, what, where, surface: null }] }
  }
  const read = node.properties.map((property) => ({ property, one: registeredBy(property) }))
  return {
    registered: read.flatMap(({ one }) => one ?? []),
    unread: read.flatMap(({ property, one }) =>
      one === null ? [unreadWidget(property, name)] : [],
    ),
  }
}

function registeredBy(property: ts.ObjectLiteralElementLike): Registered | null {
  if (!ts.isPropertyAssignment(property)) return null
  const id = nameText(property.name)
  const value = property.initializer
  const component = ts.isObjectLiteralExpression(value) ? propertyOf(value, 'component') : value
  return id === null || component === null ? null : { id, component }
}

const unreadWidget = (property: ts.ObjectLiteralElementLike, owner: string): UnknownFact => ({
  owner,
  what: `a widget that cannot be read: ${property.getText().replaceAll(/\s+/g, ' ').slice(0, 40)}`,
  where: placeOf(property),
  surface: null,
})

export type SchemaKind = 'addon' | 'node' | 'device' | 'connection' | 'search'

export const SCHEMA_WORDS: Readonly<Record<SchemaKind, readonly [string, string]>> = {
  addon: ['settings of the addon', 'Change how the addon works'],
  node: ['settings on each node', 'Change what the addon does on one node'],
  device: ['settings on each device', 'Change what the addon does on one device'],
  connection: [
    'what it asks to connect',
    'Fill in what is needed to add a device, an account or a service',
  ],
  search: ['what it asks to search the network', 'Fill in where and how to look for devices'],
}

/** The names a schema is given under. A new one is added here: nothing else says a form is a form. */
const SCHEMA_NAMES: Readonly<Record<string, SchemaKind>> = {
  globalSettingsSchema: 'addon',
  settingsSchema: 'addon',
  getSettingsSchema: 'addon',
  clusterSettingsSchema: 'addon',
  deviceDefaultsSchema: 'addon',
  nodeSettingsSchema: 'node',
  deviceSettingsSchema: 'device',
  getSettingsUISchema: 'device',
  getDeviceSettings: 'device',
  getDeviceSettingsContribution: 'device',
  configSchema: 'connection',
  getConfigSchema: 'connection',
  getDeviceConfigSchema: 'connection',
  onGetCreationSchema: 'connection',
  formSchema: 'connection',
  getDiscoveryParamsSchema: 'search',
}

export interface FoundSchema {
  readonly kind: SchemaKind
  readonly node: ts.Node
}

/** The first place a file gives each kind of schema: a method, or a property with a value. */
export function schemasIn(source: ts.SourceFile): readonly FoundSchema[] {
  const found = new Map<SchemaKind, ts.Node>()
  const look = (node: ts.Node): void => {
    const gives =
      (ts.isMethodDeclaration(node) && node.body !== undefined) ||
      (ts.isPropertyDeclaration(node) && node.initializer !== undefined) ||
      ts.isPropertyAssignment(node)
    const name = gives ? nameText(node.name) : null
    const kind = name !== null && Object.hasOwn(SCHEMA_NAMES, name) ? SCHEMA_NAMES[name] : undefined
    if (kind !== undefined && !found.has(kind)) found.set(kind, node)
    ts.forEachChild(node, look)
  }
  look(source)
  return [...found].map(([kind, node]) => ({ kind, node }))
}
