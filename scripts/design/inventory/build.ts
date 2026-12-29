/** The inventory of this repository: which files are read, in which order, and where each thing starts. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import {
  NAV_SECTION_SPECS,
  PAGE_REQUIRED_CAPABILITY,
} from '../../../packages/addon-admin-ui/src/lib/nav-data.js'
import { METHOD_ACCESS_MAP } from '../../../packages/types/src/generated/method-access-map.js'
import { METHOD_DESCRIPTIONS } from '../../../packages/types/src/generated/method-descriptions.js'
import {
  exposedFile,
  pagesIn,
  type Registered,
  registeredIn,
  schemasIn,
  SCHEMA_WORDS,
  widgetsIn,
} from './addons.js'
import { hookAliases } from './api.js'
import { ADDON_FORMS_AREA, FRAME_AREA } from './areas.js'
import { assemble, FRAME_KEY, unknownEntries } from './assemble.js'
import { menuEntries } from './menu.js'
import { humanize, type InventoryEntry } from './model.js'
import { SourceProject } from './project.js'
import { type FoundRoute, readRoutes } from './routes.js'
import { newSurface, placeOf, type Surface } from './surfaces.js'
import { unreached } from './unreached.js'
import { Walker } from './walker.js'
import { lookupIn, Words } from './words.js'

const ADMIN = 'packages/addon-admin-ui'
const LIBRARY = 'packages/ui-library/src'
const HOOKS = `${LIBRARY}/generated/system-hooks.ts`
const TYPES = 'packages/types/src'
const CLOSED = [`${TYPES}/`, `${LIBRARY}/primitives/`, `${LIBRARY}/generated/`, `${LIBRARY}/i18n/`]
const TEST = /(__tests__|test-setup|\.(spec|test|d)\.)/

const NAMES_A_SCHEMA = /Schema\b|DeviceSettings/
const FIRST_SENTENCE = /^(.*?[.!?])(\s|$)/s

/** Every file under a folder, sorted: the same inventory on every machine. */
export function filesUnder(root: string, folder: string): readonly string[] {
  const full = path.join(root, folder)
  if (!existsSync(full)) return []
  return readdirSync(full, { withFileTypes: true })
    .toSorted((one, other) => (one.name < other.name ? -1 : 1))
    .flatMap((item) => {
      const file = `${folder}/${item.name}`
      if (item.isDirectory()) return item.name === 'node_modules' ? [] : filesUnder(root, file)
      return [file]
    })
    .filter((file) => !TEST.test(file))
}

const readText = (root: string, file: string): string | null => {
  const full = path.join(root, file)
  return existsSync(full) && statSync(full).isFile() ? readFileSync(full, 'utf8') : null
}

function catalogueOf(root: string): (key: string, file: string) => string | null {
  const read = new Map<string, unknown>()
  const catalogue = (file: string): unknown => {
    if (!read.has(file)) read.set(file, JSON.parse(readText(root, file) ?? '{}'))
    return read.get(file)
  }
  return (key, file) => {
    const own = file.split('/').slice(0, 2).join('/')
    const name = key.replace(/^[^:]*:/, '')
    for (const folder of [own, ADMIN]) {
      for (const place of ['src/i18n/en.json', 'i18n/en.json']) {
        const text = lookupIn(catalogue(`${folder}/${place}`), name)
        if (text !== null) return text
      }
    }
    return null
  }
}

export const accessOf = (method: string): string | null => METHOD_ACCESS_MAP[method]?.access ?? null

/** The first sentence of what the API reference says of a method. */
export const describeMethod = (method: string): string | null => {
  const text = METHOD_DESCRIPTIONS[method]?.replaceAll(/\s+/g, ' ')
  return text === undefined ? null : (FIRST_SENTENCE.exec(text)?.[1] ?? text)
}

class Builder {
  readonly project: SourceProject
  readonly words: Words
  readonly walker: Walker
  readonly packages: readonly string[]

  constructor(readonly root: string) {
    this.project = new SourceProject(
      { read: (file) => readText(root, file) },
      {
        '@dominevo/ui-library': `${LIBRARY}/index.ts`,
        '@dominevo/types': `${TYPES}/index.ts`,
      },
    )
    this.words = new Words(this.project, catalogueOf(root))
    this.walker = new Walker({
      project: this.project,
      words: this.words,
      accessOf,
      aliases: hookAliases(this.project.file(HOOKS)),
      isClosed: (file) => CLOSED.some((folder) => file.startsWith(folder)),
    })
    this.packages = readdirSync(path.join(root, 'packages'))
      .toSorted()
      .map((name) => `packages/${name}`)
      .filter((folder) => existsSync(path.join(root, folder, 'package.json')))
  }

  /** The pages of the admin UI itself, those of its menu first: a shared dialog is theirs. */
  adminPages(): void {
    const app = this.project.lookup(`${ADMIN}/src/App.tsx`, 'App')
    if (app === null) throw new Error(`${ADMIN}/src/App.tsx has no App: the routes start there`)
    const { routes, frames, unread } = readRoutes(this.project, app.node, PAGE_REQUIRED_CAPABILITY)
    const menu = NAV_SECTION_SPECS.flatMap(({ items }) => items.map((item) => item.path))
    const rank = ({ path: address }: FoundRoute): number => {
      const place = menu.indexOf(address)
      return place === -1 ? menu.length : place
    }
    const frame = newSurface({
      kind: 'page',
      key: FRAME_KEY,
      owner: 'App',
      name: 'The frame around every page',
      where: placeOf(app.node),
    })
    this.walker.read(app.node, frame)
    for (const element of frames) this.walker.read(element, frame)
    for (const node of unread) this.walker.unknown(node, 'an address that cannot be read', frame)
    const pages = new Map<ts.Node, Surface>()
    for (const route of routes.toSorted((one, other) => rank(one) - rank(other))) {
      const same = route.declared === null ? undefined : pages.get(route.declared)
      if (same !== undefined) {
        this.addresses.set(same, [...(this.addresses.get(same) ?? []), route.path])
        continue
      }
      const page = newSurface({
        kind: 'page',
        key: route.path,
        owner: route.component,
        name: this.nameOf(route),
        where: placeOf(route.declared ?? route.element),
        shownWhen: route.shownWhen,
      })
      if (route.declared !== null) pages.set(route.declared, page)
      this.walker.read(route.element, page)
    }
  }
  /** The other addresses of a page. */
  readonly addresses = new Map<Surface, readonly string[]>()

  private nameOf(route: FoundRoute): string {
    const item = NAV_SECTION_SPECS.flatMap(({ items }) => items).find(
      ({ path: address }) => address === route.path,
    )
    const said = item && this.words.ofKey(item.labelKey, `${ADMIN}/src/App.tsx`)
    return said?.text ?? item?.fallback ?? humanize(route.component.replace(/Page$/, ''))
  }

  /** The pages of addons have a group of their own in the menu. */
  readonly addonMenu: InventoryEntry[] = []

  addonPages(): void {
    for (const folder of this.packages) {
      const file = `${folder}/package.json`
      const manifest: unknown = JSON.parse(readText(this.root, file) ?? '{}')
      for (const page of pagesIn(manifest, file)) {
        const surface = newSurface({
          kind: 'page',
          key: page.path,
          owner: page.addon,
          name: page.label,
          where: { file, line: 1 },
          addon: page.addon,
          shownWhen: [`the addon "${page.addon}" is installed`, 'the person is an administrator'],
        })
        this.walker.surfaces.add(surface)
        this.addonMenu.push({
          id: `menu:${page.path}`,
          kind: 'menu',
          area: FRAME_AREA,
          parent: `page:${FRAME_KEY}`,
          name: `${this.words.ofKey('nav.addonPages', `${ADMIN}/src/App.tsx`)?.text ?? 'Addon pages'} > ${page.label}`,
          can: `Go to "${page.label}"`,
          where: surface.where,
          shownWhen: surface.shownWhen,
          addon: page.addon,
        })
        const start = this.exposed(folder, './page')
        const main = start === null ? null : this.project.lookup(start, 'default')
        if (main !== null) this.walker.read(main.node, surface)
        else this.missing(surface, 'an addon page whose code cannot be found')
      }
    }
  }

  private missing(surface: Surface, what: string): void {
    const { owner, where } = surface
    this.walker.unknowns.set(`${surface.key}:${what}`, { owner, what, where, surface })
  }

  private exposed(folder: string, name: string): string | null {
    const builds = readdirSync(path.join(this.root, folder)).filter((file) =>
      /^vite\..*ts$/.test(file),
    )
    for (const build of builds.toSorted()) {
      const source = this.project.file(`${folder}/${build}`)
      const file = source === null ? null : exposedFile(source, name)
      if (file !== null) return `${folder}/${file}`
    }
    return null
  }

  widgets(): void {
    const dashboards = `${ADMIN}/src/dashboards/widgets/registry.ts`
    this.registered(dashboards, 'CORE_WIDGETS', 'dashboard', ['it is placed on a dashboard'])
    this.registered(`${LIBRARY}/widgets/host-widgets.ts`, 'HOST_WIDGETS', '', [
      'the settings of the device ask for it',
    ])
    for (const folder of this.packages.filter((one) => one.startsWith('packages/addon-'))) {
      const file = this.exposed(folder, './widgets')
      if (file !== null) this.addonWidgets(folder, file)
    }
  }

  private registry(file: string, name: string): readonly Registered[] {
    const { registered, unread } = registeredIn(this.project, file, name)
    for (const fact of unread) {
      const { where, what } = fact
      this.walker.unknowns.set(`${where.file}:${where.line}:${what}`, fact)
    }
    return registered
  }

  private registered(
    file: string,
    name: string,
    prefix: string,
    shownWhen: readonly string[],
  ): void {
    for (const { id, component } of this.registry(file, name)) {
      const key = prefix === '' ? id : `${prefix}/${id}`
      const label = humanize(id.replace(/^.*\//, ''))
      this.widget({ key, name: label, node: component, shownWhen, addon: null }, component)
    }
  }

  private addonWidgets(folder: string, file: string): void {
    const addon = folder.replace('packages/addon-', '')
    const components = this.registry(file, 'default')
    const said = filesUnder(this.root, `${folder}/src`)
      .flatMap((one) => this.project.file(one) ?? [])
      .flatMap((source) => widgetsIn(this.project, this.words, source))
    for (const { id, name, node } of said) {
      const component = components.find((one) => one.id === id)?.component ?? null
      const shownWhen = [`the addon "${addon}" is installed`]
      const start = { key: `${addon}/${id}`, name: name ?? humanize(id), node, shownWhen, addon }
      this.widget(start, component)
    }
  }

  private widget(start: WidgetStart, component: ts.Expression | null): void {
    const { key, name, node, shownWhen, addon } = start
    const owner = humanize(key)
    const surface = newSurface({
      kind: 'widget',
      key,
      owner,
      name,
      where: placeOf(node),
      shownWhen,
      addon,
    })
    if (component !== null) this.walker.read(component, surface)
    else {
      this.walker.surfaces.add(surface)
      this.missing(surface, 'a widget whose component cannot be found')
    }
  }

  /** One entry for each kind of schema a package gives, wherever in it. */
  schemas(): readonly InventoryEntry[] {
    const folders = this.packages.filter((one) => /\/(addon-|system$)/.test(one))
    return folders.flatMap((folder) => {
      const addon = folder.replace(/^packages\/(addon-)?/, '')
      const seen = new Set<string>()
      return filesUnder(this.root, `${folder}/src`).flatMap((file) => {
        const text = file.endsWith('.ts') ? readText(this.root, file) : null
        // Most files have none, and reading them all as trees takes minutes.
        const source = text !== null && NAMES_A_SCHEMA.test(text)
        const tree = source ? this.project.file(file) : null
        return (tree === null ? [] : schemasIn(tree)).flatMap(({ kind, node }) => {
          if (seen.has(kind)) return []
          seen.add(kind)
          const [what, can] = SCHEMA_WORDS[kind]
          const entry: InventoryEntry = {
            id: `form:${addon}:${kind}`,
            kind: 'form',
            area: ADDON_FORMS_AREA,
            parent: null,
            name: `${humanize(addon)}: ${what}`,
            can,
            where: placeOf(node),
            addon,
          }
          return [entry]
        })
      })
    })
  }
}

interface WidgetStart {
  readonly key: string
  readonly name: string
  readonly node: ts.Node
  readonly shownWhen: readonly string[]
  readonly addon: string | null
}

export function buildInventory(root: string): readonly InventoryEntry[] {
  const builder = new Builder(root)
  builder.adminPages()
  builder.widgets()
  builder.addonPages()
  const { walker, project, words, addresses } = builder
  const left = unreached(
    project,
    filesUnder(root, `${ADMIN}/src`).filter((file) => file.endsWith('.tsx')),
    (file) => walker.wasIn(file),
  )
  const pages = assemble({ surfaces: walker.surfaces, accessOf, describe: describeMethod })
  const also = new Map([...addresses].map(([page, list]) => [`page:${page.key}`, list]))
  const entries = [
    ...menuEntries(
      NAV_SECTION_SPECS,
      PAGE_REQUIRED_CAPABILITY,
      (key) => words.ofKey(key, `${ADMIN}/src/App.tsx`)?.text ?? null,
    ),
    ...builder.addonMenu,
    ...pages.map((entry) => {
      const list = also.get(entry.id)
      return list === undefined
        ? entry
        : { ...entry, can: `${entry.can} (also at ${list.join(', ')})` }
    }),
    ...builder.schemas(),
    ...unknownEntries([...walker.unknowns.values(), ...left]),
  ]
  return entries.toSorted((one, other) => (one.id < other.id ? -1 : one.id > other.id ? 1 : 0))
}
