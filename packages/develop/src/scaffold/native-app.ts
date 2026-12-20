/**
 * Templates of the native-app form: an `app-source` entry of kind `rn-plugin` (the
 * addon's own React Native app, run inside the viewer shell), the bundle entry, the
 * version key and a bundle test against a fake host. `kind: native-app` emits these
 * alone; `kind: app-page` with `native: true` emits them next to the page remote.
 * Mechanism and refusal paths: `docs/architecture/native-apps.md`.
 */

/** The host API a fresh scaffold declares: `AppSections`-era, the lowest the starter app needs. */
export const NATIVE_APP_HOST_API = 4

/** A `native-app` addon: offers the app and nothing else. */
export const NATIVE_APP_ADDON_TS = `/**
 * <%= displayName %> — a native app in the viewer shell (\`app-source\`, D1096): the
 * addon's own React Native plugin (\`src/rn-app/\`), built into \`dist/rn-app/\` and
 * downloaded by the viewer from \`/api/addon-assets/<%= fileName %>/\`.
 */
import { fileURLToPath } from 'node:url'
import {
  BaseAddon,
  appSourceCapability,
  type IAppSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { declareApps } from './app-source.js'

export class <%= className %>Addon extends BaseAddon<Record<string, never>> {
  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const apps: IAppSourceProvider = {
      // dist/<%= fileName %>.addon.js: the package root is one level up (the package is an
      // ES module, so no __dirname). Asked on every listing, so a rebuild + deploy reaches
      // the viewer without a restart of this code.
      listApps: async () =>
        declareApps(fileURLToPath(new URL('..', import.meta.url)), (message) =>
          this.ctx.logger.warn(message),
        ),
    }
    this.ctx.logger.info('<%= displayNameTs %> addon initialized')
    return [{ capability: appSourceCapability, provider: apps }]
  }
}

export default <%= className %>Addon
`

/** The app declaration of a \`native-app\`: no bundle built means no app (an empty list). */
export const NATIVE_APP_SOURCE_TS = `/**
 * The native app in the shell drawer (\`app-source\`, D1096). \`version\` is the build's
 * cache key (\`readPluginVersion\`); \`null\` (bundles not built) declares no app.
 */
import type { AppDeclaration } from '@dominevo/types'
import {
  PLUGIN_NATIVE_ASSET,
  PLUGIN_WEB_ASSET,
  readPluginVersion,
} from './rn-app/plugin-version.js'

export const APP_ID = '<%= fileName %>'
/** The host API the bundle is built against: the \`hostApi\` export of \`rn-app/index.tsx\`. */
export const PLUGIN_HOST_API = <%= hostApi %>

/** The apps of the package at \`packageDir\`; says why when the bundle is missing. */
export function declareApps(
  packageDir: string,
  warn: (message: string) => void,
): readonly AppDeclaration[] {
  const version = readPluginVersion(packageDir)
  if (version === null) {
    warn('<%= displayNameTs %>: the app bundle is not built (dist/rn-app), so no app is declared; run the build and deploy')
  }
  return buildApp(version)
}

export function buildApp(version: string | null): readonly AppDeclaration[] {
  if (version === null) return []
  return [
    {
      id: APP_ID,
      label: { key: 'apps.<%= fileName %>', fallback: '<%= displayNameTs %>' },
      icon: { kind: 'glyph', name: 'layout-dashboard' },
      entry: {
        kind: 'rn-plugin',
        native: PLUGIN_NATIVE_ASSET,
        web: PLUGIN_WEB_ASSET,
        hostApi: PLUGIN_HOST_API,
        version,
      },
      reach: { kind: 'hub' },
      adminOnly: true,
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
  ]
}
`

/** The app declaration of an \`app-page\` with \`native\`: the page stays the entry until the bundle is built. */
export const APP_PAGE_NATIVE_SOURCE_TS = `/**
 * The app in the shell drawer (\`app-source\`, D1096). Built, it is the native plugin the
 * viewer runs; not built (\`version === null\`), it is the page, so the app is never absent.
 * The page stays reachable at \`/addon/<%= fileName %>\` either way (\`pages[]\`).
 */
import type { AppDeclaration } from '@dominevo/types'
import {
  PLUGIN_NATIVE_ASSET,
  PLUGIN_WEB_ASSET,
  readPluginVersion,
} from './rn-app/plugin-version.js'

export const APP_ID = '<%= fileName %>'
/** The host API the bundle is built against: the \`hostApi\` export of \`rn-app/index.tsx\`. */
export const PLUGIN_HOST_API = <%= hostApi %>

/** The apps of the package at \`packageDir\`; says why the page stands in when the bundle is missing. */
export function declareApps(
  packageDir: string,
  warn: (message: string) => void,
): readonly AppDeclaration[] {
  const version = readPluginVersion(packageDir)
  if (version === null) {
    warn('<%= displayNameTs %>: the app bundle is not built (dist/rn-app), so the page is the app; run the build and deploy')
  }
  return [buildApp(version)]
}

export function buildApp(version: string | null): AppDeclaration {
  return {
    id: APP_ID,
    label: { key: 'apps.<%= fileName %>', fallback: '<%= displayNameTs %>' },
    icon: { kind: 'glyph', name: 'layout-dashboard' },
    entry:
      version === null
        ? { kind: 'addon-page', pageId: APP_ID }
        : {
            kind: 'rn-plugin',
            native: PLUGIN_NATIVE_ASSET,
            web: PLUGIN_WEB_ASSET,
            hostApi: PLUGIN_HOST_API,
            version,
          },
    reach: { kind: 'hub' },
    adminOnly: true,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}
`

export const PLUGIN_VERSION_TS = `import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Where the build writes the plugin, relative to the package root: the \`rn-plugin\` entry's asset paths. */
export const PLUGIN_NATIVE_ASSET = 'dist/rn-app/index.native.js'
export const PLUGIN_WEB_ASSET = 'dist/rn-app/index.web.js'

/**
 * The cache key of the built plugin: the package version plus a hash of both bundles, so a
 * rebuild of the same package version still reaches a device that cached the old one.
 * \`null\` when the bundles are not built (a dev checkout).
 */
export function readPluginVersion(packageDir: string): string | null {
  const native = join(packageDir, PLUGIN_NATIVE_ASSET)
  const web = join(packageDir, PLUGIN_WEB_ASSET)
  if (!existsSync(native) || !existsSync(web)) return null
  const pkg: unknown = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
  const version =
    typeof pkg === 'object' && pkg !== null && 'version' in pkg && typeof pkg.version === 'string'
      ? pkg.version
      : '0'
  const hash = createHash('sha256')
    .update(readFileSync(native))
    .update(readFileSync(web))
    .digest('hex')
    .slice(0, 12)
  return \`\${version}+\${hash}\`
}
`

export const RN_APP_INDEX_TSX = `/**
 * Entry of <%= displayName %>'s React Native plugin. The viewer evaluates the built bundle
 * and mounts \`default\` as the app's root; \`hostApi\` is the lowest host contract that
 * has what the app uses (the viewer refuses a number above its own).
 */
import { <%= className %>App } from './<%= className %>App'

export const hostApi = <%= hostApi %>
export default <%= className %>App
`

export const RN_APP_COMPONENT_TSX = `import { EmptyState } from '@dominevo/viewer-kit'
import { useAppT } from './i18n'

export interface <%= className %>AppProps {
  readonly appId: string
  /** Sub-path of a deep link; an app without deep links ignores it. */
  readonly initialPath?: string
}

/**
 * The app's root. Reach the hub only through \`@dominevo/viewer-kit\` (\`useCapQuery\`,
 * \`useHubUrl\` + \`useAuthHeaders\`); colours and spacing come from \`useKitTheme()\`.
 */
export function <%= className %>App(_props: <%= className %>AppProps) {
  const t = useAppT()
  return <EmptyState title={t('app.title')} body={t('app.hint')} />
}
`

export const RN_APP_I18N_TS = `import { useKitLanguage, useT } from '@dominevo/viewer-kit'

/** The app's own strings, English and Italian; the viewer's catalog is asked first, this is the fallback. */
const CATALOG: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  en: {
    'app.title': '<%= displayNameTs %>',
    'app.hint': 'Replace this screen with your own.',
  },
  it: {
    'app.title': '<%= displayNameTs %>',
    'app.hint': 'Sostituisci questa schermata con la tua.',
  },
}

export function useAppT(): (key: string) => string {
  const kitT = useT()
  const { resolved } = useKitLanguage()
  const table = CATALOG[resolved] ?? CATALOG['en'] ?? {}
  return (key) => kitT(\`<%= fileName %>:\${key}\`, table[key] ?? CATALOG['en']?.[key] ?? key)
}
`

/** The slice of the viewer-kit this scaffold's types need is the published \`@dominevo/viewer-kit\` package. */
export const RN_APP_HOST_AMBIENT_TS = `/**
 * Typing note: \`react\`, \`react-native\` and \`@dominevo/viewer-kit\` are host modules the
 * viewer provides at run time (never bundled). \`@dominevo/viewer-kit\` is types-only; declare
 * here the slice of any other host module the app calls, so adding a prop is a review point.
 */
export {}
`

export const BUNDLE_SPEC_TS = `import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRnPlugin, RN_PLUGIN_HOST_MODULES } from '@dominevo/develop'
import { afterAll, describe, expect, it } from 'vitest'
import { PLUGIN_HOST_API } from '../app-source.js'

/** The host API this viewer-side contract test plays: raise it only with the app's \`hostApi\`. */
const HOST_API = <%= hostApi %>

const out = mkdtempSync(join(tmpdir(), '<%= fileName %>-rn-'))
afterAll(() => rmSync(out, { recursive: true, force: true }))

interface Loaded {
  readonly required: readonly string[]
  readonly exports: { default?: unknown; hostApi?: unknown }
}

const nodeRequire = createRequire(import.meta.url)
let loads = 0

/**
 * Evaluate the bundle the way the viewer does, against a require that only knows the host
 * modules. The bundle is wrapped in a CommonJS factory file and loaded by Node, so no
 * dynamic code evaluation is needed; each load gets its own file (no module cache hit).
 */
function load(withheld: readonly string[] = []): Loaded {
  const source = readFileSync(join(out, 'index.native.js'), 'utf8')
  const required: string[] = []
  const hostRequire = (id: string): object => {
    required.push(id)
    const known = RN_PLUGIN_HOST_MODULES.some((m) => id === m || id.startsWith(\`\${m}/\`))
    if (!known || withheld.includes(id)) {
      throw new Error(\`module \${id} is not provided by this app (host API \${HOST_API})\`)
    }
    return {
      EmptyState: () => null,
      useT: () => (_key: string, fallback: string) => fallback,
      useKitLanguage: () => ({ resolved: 'en' }),
    }
  }
  const module: { exports: Loaded['exports'] } = { exports: {} }
  loads += 1
  const factoryPath = join(out, \`host-eval-\${loads}.cjs\`)
  writeFileSync(factoryPath, \`module.exports = function (require, module, exports) {\\n\${source}\\n}\\n\`)
  const factory: unknown = nodeRequire(factoryPath)
  if (typeof factory !== 'function') throw new Error('the bundle factory did not load')
  factory(hostRequire, module, module.exports)
  return { required, exports: module.exports }
}

describe('<%= displayName %> plugin bundle', () => {
  it('builds, evaluates against a fake host and exports a root component', async () => {
    await buildRnPlugin({ entry: join(import.meta.dirname, '..', 'rn-app', 'index.tsx'), outDir: out })
    const { exports, required } = load()
    expect(typeof exports.default).toBe('function')
    expect(exports.hostApi).toBe(PLUGIN_HOST_API)
    expect(Number(exports.hostApi)).toBeLessThanOrEqual(HOST_API)
    expect(required.every((id) => RN_PLUGIN_HOST_MODULES.some((m) => id === m))).toBe(true)
  })

  it('a host without a module the app needs refuses by name (the eval-error screen)', () => {
    expect(() => load(['@dominevo/viewer-kit'])).toThrow(/@dominevo\\/viewer-kit is not provided/)
  })
})
`

export const NATIVE_APP_WORKSPACE_TSCONFIG = `{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "resolveJsonModule": true,
    "declaration": false,
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "noEmit": true,
    "paths": { "@dominevo/viewer-kit": ["../viewer-kit/index.d.ts"] }
  },
  "include": ["src/**/*"],
  "exclude": ["dist", "node_modules"]
}
`

/** The standalone page tsconfig plus nothing: a standalone package resolves the kit types from node_modules. */
export const NATIVE_APP_README_SECTION = `
## The native app

\`src/rn-app/\` is a React Native app the viewer downloads and runs. \`npm run build:app\`
(also part of \`npm run build\`) bundles it into \`dist/rn-app/index.{native,web}.js\`;
\`src/app-source.ts\` declares it with a cache \`version\` that changes on every rebuild.
\`npm test\` builds the bundle and evaluates it against a fake host that provides only the
modules the viewer does. Read the \`dominevo-app\` skill (\`dominevo develop skill dominevo-app\`)
before adding a dependency or a host module.
`
