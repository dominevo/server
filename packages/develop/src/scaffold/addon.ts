import * as fs from 'node:fs'
import * as path from 'node:path'
import { toClassName, toFileName } from '../naming.js'
import { CORE_EXAMPLES } from '../examples/catalogue.js'
import type { ScaffoldAddonOptions, ScaffoldAddonResult, ScaffoldTarget } from '../types.js'
import {
  DEVICE_ADDON_TS,
  DEVICE_ADOPTION_TS,
  DEVICE_DEVICES_TS,
  DEVICE_INSTANCES_TS,
} from './integration-device.js'
import { EXPORTER_ADDON_TS, EXPORTER_INSTANCES_TS } from './integration-exporter.js'
import { SERVICE_ADDON_TS, SERVICE_INSTANCES_TS } from './integration-service.js'
import {
  APP_PAGE_ADDON_TS,
  APP_PAGE_I18N_INDEX,
  APP_PAGE_TSX,
  APP_SOURCE_TS,
  MANIFEST_EN_JSON,
  MANIFEST_IT_JSON,
  PAGE_EN_JSON,
  PAGE_INDEX_HTML,
  PAGE_IT_JSON,
  PAGE_VITE_CONFIG,
  UTILITIES_CSS_ENTRY,
  VITE_ENV_D_TS,
  WORKSPACE_INDEX_CSS,
} from './app-page.js'
import {
  GITIGNORE,
  STANDALONE_PAGE_TSCONFIG,
  STANDALONE_README,
  STANDALONE_TSCONFIG,
  STANDALONE_VITE_CONFIG,
  WORKSPACE_PAGE_TSCONFIG,
  TYPES_FLOOR,
  UI_LIBRARY_FLOOR,
  VIEWER_KIT_FLOOR,
  DEVELOP_FLOOR,
  atLeast,
  packageJsonParts,
  readVitePreset,
  remoteNameOf,
  workspacePackageVersion,
} from './standalone.js'
import {
  APP_PAGE_NATIVE_SOURCE_TS,
  BUNDLE_SPEC_TS,
  NATIVE_APP_ADDON_TS,
  NATIVE_APP_HOST_API,
  NATIVE_APP_README_SECTION,
  NATIVE_APP_SOURCE_TS,
  NATIVE_APP_WORKSPACE_TSCONFIG,
  PLUGIN_VERSION_TS,
  RN_APP_COMPONENT_TSX,
  RN_APP_HOST_AMBIENT_TS,
  RN_APP_I18N_TS,
  RN_APP_INDEX_TSX,
} from './native-app.js'
import { htmlText, jsonText, plainText, renderTemplate, tsText } from './templates.js'

const KIND_EXAMPLE: Record<NonNullable<ScaffoldAddonOptions['kind']>, string | null> = {
  empty: null,
  provider: 'provider-rtsp',
  notifier: 'notifiers',
  osd: 'osd-manager',
  'post-analysis': 'post-analysis',
  'model-studio': 'model-studio',
  'admin-ui': 'admin-ui',
  'device-integration': 'provider-enpal',
  'service-integration': 'integration-service',
  exporter: 'ha-export',
  'app-page': 'model-studio',
  'native-app': 'native-app-net-tools',
}

export const INTEGRATION_NOTES: readonly string[] = [
  'Public examples: `dominevo/addon-examples` (`example-device-integration`, `example-service-integration`, `example-exporter`).',
  '',
  'Integration rules (D1007, D996, D1009):',
  '- The integration is a typed instance record served through `integration-instances`; a secret is a `password` field (`.meta({ secret: true })` on the kind).',
  '- Addon-wide settings are scoped (D986): declare `scopedSettingsCapabilities()` plus `clusterSettingsSchema(cap)` / `nodeSettingsSchema(cap)` / `deviceDefaultsSchema(cap)`, and read or write them through `this.clusterSettings(cap, schema)` / `this.nodeSettings(cap, schema)` / `this.deviceDefaults(cap, schema)`. Callers go through `addonSettings.getScopedSettings` / `updateScopedSettings` / `readScopedValues`. No `integration_settings`, no `integrations.getSettings` / `setSettings` (retired).',
  '- Data changes go through a D987 migration with read-back, never a dual read path.',
  '- The Gateway is a SIBLING of the devices it brings, never their parent.',
  '- An exporter provides `integration-instances` and is multi-instance: minted ids, exposure keyed by instance id.',
  '',
]

/** What an integration kind changes in the generated package: manifest fields, caps, source files. */
interface IntegrationKindPlan {
  /** Manifest fields placed after the addon id. */
  readonly manifestFields: readonly string[]
  readonly capabilities: readonly string[]
  readonly category: string
  readonly files: readonly {
    readonly relative: string
    readonly template: string
  }[]
}

function integrationPlan(
  kind: NonNullable<ScaffoldAddonOptions['kind']>,
  fileName: string,
): IntegrationKindPlan | null {
  switch (kind) {
    case 'device-integration':
      return {
        manifestFields: [
          '"integrationRole": "devices"',
          '"instanceMode": "multiple"',
          '"mode": "account"',
        ],
        capabilities: [
          'device-provider',
          'integration-instances',
          'device-adoption',
          'device-removal-hook',
        ],
        category: 'providers',
        files: [
          { relative: `src/${fileName}.addon.ts`, template: DEVICE_ADDON_TS },
          {
            relative: `src/${fileName}-instances.ts`,
            template: DEVICE_INSTANCES_TS,
          },
          {
            relative: `src/${fileName}-devices.ts`,
            template: DEVICE_DEVICES_TS,
          },
          {
            relative: `src/${fileName}-adoption.ts`,
            template: DEVICE_ADOPTION_TS,
          },
        ],
      }
    case 'service-integration':
      return {
        manifestFields: ['"integrationRole": "services"', '"instanceMode": "multiple"'],
        capabilities: ['integration-instances'],
        category: 'messaging',
        files: [
          { relative: `src/${fileName}.addon.ts`, template: SERVICE_ADDON_TS },
          {
            relative: `src/${fileName}-instances.ts`,
            template: SERVICE_INSTANCES_TS,
          },
        ],
      }
    case 'exporter':
      return {
        manifestFields: ['"integrationRole": "services"', '"instanceMode": "multiple"'],
        capabilities: ['device-export', 'integration-instances'],
        category: 'messaging',
        files: [
          { relative: `src/${fileName}.addon.ts`, template: EXPORTER_ADDON_TS },
          {
            relative: `src/${fileName}-instances.ts`,
            template: EXPORTER_INSTANCES_TS,
          },
        ],
      }
    default:
      return null
  }
}

/**
 * Scaffold a new addon package under `packages/addon-<name>/`.
 * Aligned with `@dominevo/nx-plugin:addon` templates, plus a vite.config.ts
 * entries map (the silent miss the Nx generator historically omitted).
 */
export function scaffoldAddon(options: ScaffoldAddonOptions): ScaffoldAddonResult {
  const fileName = toFileName(options.name)
  const className = toClassName(fileName)
  // An absolute directory is used as given; a relative one is under the workspace.
  const absoluteDirectory = options.directory !== undefined && path.isAbsolute(options.directory)
  const baseRoot =
    absoluteDirectory && options.directory ? options.directory : options.workspaceRoot
  const directory = absoluteDirectory ? '' : (options.directory ?? 'packages')
  const projectRoot = path.join(baseRoot, directory, `addon-${fileName}`)
  const displayName = options.displayName ?? className
  const description = options.description ?? `${displayName} — Dominevo addon.`
  const kind = options.kind ?? 'empty'
  const target = options.target ?? 'workspace'
  const standalone = target === 'standalone'
  const page = kind === 'app-page'
  const nativeOnly = kind === 'native-app'
  if (options.native === true && !page && !nativeOnly) {
    throw new Error('`native` applies to kind `app-page` (or use kind `native-app`)')
  }
  const native = nativeOnly || options.native === true

  if (fs.existsSync(projectRoot) && !options.dryRun) {
    throw new Error(`Target already exists: ${projectRoot}`)
  }

  const versions = {
    types: atLeast(workspacePackageVersion(options.workspaceRoot, 'types'), TYPES_FLOOR),
    uiLibrary: atLeast(
      workspacePackageVersion(options.workspaceRoot, 'ui-library'),
      UI_LIBRARY_FLOOR,
    ),
    viewerKit: atLeast(workspacePackageVersion(options.workspaceRoot, 'viewer-kit'), VIEWER_KIT_FLOOR),
    develop: atLeast(workspacePackageVersion(options.workspaceRoot, 'develop'), DEVELOP_FLOOR),
  }
  const parts = packageJsonParts({
    fileName,
    displayName,
    target,
    kind,
    native,
    versions,
  })
  const remoteName = remoteNameOf(fileName)

  const vars: Record<string, string> = {
    fileName,
    className,
    displayName: plainText(displayName),
    description: plainText(description),
    displayNameJson: jsonText(displayName),
    descriptionJson: jsonText(description),
    displayNameTs: tsText(displayName),
    displayNameHtml: htmlText(displayName),
    projectRoot: path.relative(baseRoot, projectRoot).replace(/\\/g, '/'),
    packageName: parts.packageName,
    scripts: parts.scripts,
    peerDependencies: parts.peerDependencies,
    dependencies: parts.dependencies,
    devDependencies: parts.devDependencies,
    filesList: parts.files,
    pagesField: parts.pagesField,
    remoteName,
    uiLibraryVersion: versions.uiLibrary,
    utilitiesCssField: standalone ? "\n    utilitiesCss: 'dist/page.utilities.css'," : '',
    cssImport: standalone ? '' : "import './index.css'\n",
    tailwindImport: standalone ? '' : "import tailwindcss from '@tailwindcss/vite'\n",
    tailwindPlugin: standalone ? '' : '    tailwindcss(),\n',
    cssNote: page ? ' + dist/page.utilities.css' : '',
    hostApi: String(NATIVE_APP_HOST_API),
    appImports: native
      ? "import { fileURLToPath } from 'node:url'\n"
      : '',
    appImport: native ? 'declareApps' : 'buildApp',
    appCall: native
      ? "declareApps(fileURLToPath(new URL('..', import.meta.url)), (message) =>\n        this.ctx.logger.warn(message),\n      )"
      : '[buildApp()]',
  }

  const plan = integrationPlan(kind, fileName)
  vars['extraFields'] = (plan?.manifestFields ?? []).map((f) => `\n        ${f},`).join('')
  vars['categoryField'] = plan ? `\n        "category": "${plan.category}",` : ''
  const capabilityNames = page
    ? ['addon-pages-source', 'app-source']
    : nativeOnly
      ? ['app-source']
      : (plan?.capabilities ?? [])
  vars['capabilities'] = JSON.stringify(
    capabilityNames.map((name) => ({ name })),
    null,
    2,
  )
    .split('\n')
    .join('\n        ')

  const files: { relative: string; content: string }[] = [
    { relative: 'package.json', content: renderTemplate(PACKAGE_JSON, vars) },
    {
      relative: 'README.md',
      content:
        renderTemplate(standalone ? STANDALONE_README : README_MD, vars) +
        (native ? NATIVE_APP_README_SECTION : ''),
    },
    { relative: 'CHANGELOG.md', content: CHANGELOG_MD },
    { relative: 'tsconfig.json', content: tsconfigFor(target, page, native) },
    {
      relative: 'vite.config.ts',
      content: renderTemplate(standalone ? STANDALONE_VITE_CONFIG : VITE_CONFIG, vars),
    },
    { relative: 'src/index.ts', content: renderTemplate(INDEX_TS, vars) },
    ...(standalone
      ? [
          { relative: '.gitignore', content: GITIGNORE },
          { relative: 'tools/vite-lib.preset.ts', content: readVitePreset() },
        ]
      : []),
    ...(page ? appPageFiles(fileName, vars, standalone, native) : []),
    ...(native ? nativeAppFiles(vars, nativeOnly) : []),
    ...(plan
      ? plan.files.map((f) => ({
          relative: f.relative,
          content: renderTemplate(f.template, vars),
        }))
      : [
          {
            relative: `src/${fileName}.addon.ts`,
            content: renderTemplate(
              page ? APP_PAGE_ADDON_TS : nativeOnly ? NATIVE_APP_ADDON_TS : ADDON_TS,
              vars,
            ),
          },
        ]),
  ]

  const exampleId = KIND_EXAMPLE[kind]
  const example = exampleId ? CORE_EXAMPLES.find((e) => e.id === exampleId) : undefined
  if (example) {
    files.push({
      relative: 'DEVELOP.md',
      content: [
        `# ${displayName}`,
        '',
        `Scaffolded as kind \`${kind}\`. Study this core example before wiring:`,
        '',
        `- \`${example.packageDir}\` — ${example.demonstrates}`,
        '',
        ...(plan ? INTEGRATION_NOTES : []),
        'Rules:',
        '- One addon = one process (shared `execution.group` only when allowed).',
        '- Never import another addon; use `ctx.api`.',
        '- Declare capabilities by name in `package.json` → `dominevo.addons[].capabilities`.',
        '- After any `*.cap.ts` change: `npm run codegen`.',
        standalone
          ? '- Deploy before expecting logs: `npm run deploy` (`dominevo deploy .`).'
          : '- Deploy before expecting logs: `dominevo deploy packages/addon-' + fileName + '`.',
        '',
      ].join('\n'),
    })
  }

  const written: string[] = []
  if (!options.dryRun) {
    for (const file of files) {
      const abs = path.join(projectRoot, file.relative)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, file.content, 'utf8')
      written.push(path.relative(baseRoot, abs))
    }
  } else {
    for (const file of files) {
      written.push(path.join(path.relative(baseRoot, projectRoot), file.relative))
    }
  }

  return {
    packageDir: projectRoot,
    relativeDir: path.relative(baseRoot, projectRoot),
    filesWritten: written,
    contents: files.map((file) => ({
      path: path.join(path.relative(baseRoot, projectRoot), file.relative),
      content: file.content,
    })),
    nextSteps: [
      `cd ${path.relative(baseRoot, projectRoot)}`,
      'Implement providers in onInitialize and declare caps in package.json',
      ...(standalone
        ? [
            'npm install && npm run build',
            'dominevo develop validate .  (from a Dominevo checkout: pass the absolute path)',
            'npm run deploy',
          ]
        : [
            'npm run build -w @dominevo/addon-' + fileName,
            'npx tsx scripts/check-addon-entries.ts',
            ...(page ? ['npx tsx scripts/check-addon-page-css.ts --write'] : []),
            'dominevo deploy packages/addon-' + fileName,
          ]),
      ...(example
        ? [`Study example: ${example.packageDir}`]
        : [`dominevo develop find-example <topic>`]),
    ],
  }
}

/** The tsconfig for each target: a standalone one extends nothing outside the package. */
function tsconfigFor(target: ScaffoldTarget, page: boolean, native: boolean): string {
  if (target === 'standalone') {
    return page || native ? STANDALONE_PAGE_TSCONFIG : STANDALONE_TSCONFIG
  }
  if (native) return NATIVE_APP_WORKSPACE_TSCONFIG
  return page ? WORKSPACE_PAGE_TSCONFIG : TSCONFIG
}

interface ScaffoldFile {
  readonly relative: string
  readonly content: string
}

/** The page remote, the app declaration, the catalogs and the dev shell of an `app-page`. */
function appPageFiles(
  fileName: string,
  vars: Readonly<Record<string, string>>,
  standalone: boolean,
  native: boolean,
): readonly ScaffoldFile[] {
  return [
    {
      relative: `src/${fileName}.addon.ts`,
      content: renderTemplate(APP_PAGE_ADDON_TS, vars),
    },
    {
      relative: 'src/app-source.ts',
      content: renderTemplate(native ? APP_PAGE_NATIVE_SOURCE_TS : APP_SOURCE_TS, vars),
    },
    { relative: 'src/page.tsx', content: renderTemplate(APP_PAGE_TSX, vars) },
    { relative: 'src/vite-env.d.ts', content: VITE_ENV_D_TS },
    {
      relative: 'src/i18n/index.ts',
      content: renderTemplate(APP_PAGE_I18N_INDEX, vars),
    },
    {
      relative: 'src/i18n/en.json',
      content: renderTemplate(PAGE_EN_JSON, vars),
    },
    {
      relative: 'src/i18n/it.json',
      content: renderTemplate(PAGE_IT_JSON, vars),
    },
    {
      relative: 'i18n/en.json',
      content: renderTemplate(MANIFEST_EN_JSON, vars),
    },
    {
      relative: 'i18n/it.json',
      content: renderTemplate(MANIFEST_IT_JSON, vars),
    },
    { relative: 'index.html', content: renderTemplate(PAGE_INDEX_HTML, vars) },
    {
      relative: 'vite.page.config.ts',
      content: renderTemplate(PAGE_VITE_CONFIG, vars),
    },
    standalone
      ? { relative: 'src/page.utilities.css', content: UTILITIES_CSS_ENTRY }
      : { relative: 'src/index.css', content: WORKSPACE_INDEX_CSS },
  ]
}

/** The React Native app, its version key, the catalogs of a native-only addon and the bundle test. */
function nativeAppFiles(
  vars: Readonly<Record<string, string>>,
  nativeOnly: boolean,
): readonly ScaffoldFile[] {
  return [
    ...(nativeOnly
      ? [
          { relative: 'src/app-source.ts', content: renderTemplate(NATIVE_APP_SOURCE_TS, vars) },
          { relative: 'i18n/en.json', content: renderTemplate(MANIFEST_EN_JSON, vars) },
          { relative: 'i18n/it.json', content: renderTemplate(MANIFEST_IT_JSON, vars) },
        ]
      : []),
    { relative: 'src/rn-app/plugin-version.ts', content: PLUGIN_VERSION_TS },
    { relative: 'src/rn-app/index.tsx', content: renderTemplate(RN_APP_INDEX_TSX, vars) },
    {
      relative: `src/rn-app/${vars['className']}App.tsx`,
      content: renderTemplate(RN_APP_COMPONENT_TSX, vars),
    },
    { relative: 'src/rn-app/i18n.ts', content: renderTemplate(RN_APP_I18N_TS, vars) },
    { relative: 'src/rn-app/host-modules-ambient.ts', content: RN_APP_HOST_AMBIENT_TS },
    { relative: 'src/__tests__/bundle.spec.ts', content: renderTemplate(BUNDLE_SPEC_TS, vars) },
  ]
}

const PACKAGE_JSON = `{
  "name": "<%= packageName %>",
  "version": "0.1.0",
  "description": "<%= descriptionJson %>",
  "keywords": [
    "dominevo",
    "addon",
    "dominevo-addon"
  ],
  "license": "MIT",
  "type": "module",
  "main": "./dist/index.js",
  "module": "./dist/index.mjs",
  "exports": {
    ".": {
      "import": "./dist/index.mjs",
      "require": "./dist/index.js"
    },
    "./package.json": "./package.json"
  },
  "dominevo": {
    "displayName": "<%= displayNameJson %>",
    "addons": [
      {
        "id": "<%= fileName %>",<%= extraFields %><%= categoryField %>
        "name": "<%= displayNameJson %>",
        "description": "<%= descriptionJson %>",
        "entry": "./dist/<%= fileName %>.addon.js",
        "execution": {
          "placement": "hub-only"
        },
        "capabilities": <%= capabilities %><%= pagesField %>
      }
    ]
  },
  "files": <%= filesList %>,
  "scripts": <%= scripts %>,
  "peerDependencies": <%= peerDependencies %>,
  "dependencies": <%= dependencies %>,
  "devDependencies": <%= devDependencies %>
}
`

const README_MD = `# <%= displayName %>

<%= description %>

<!-- readme:generated:start (derived from the manifest; edit outside this block) -->
<!-- readme:generated:end -->
`

const CHANGELOG_MD = `# Changelog

All notable changes to this package are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Initial release.
`

const TSCONFIG = `{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "./src",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "declaration": false,
    "noEmit": true
  },
  "include": [
    "src/**/*"
  ],
  "exclude": [
    "dist",
    "node_modules"
  ]
}
`

const VITE_CONFIG = `import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'

export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    '<%= fileName %>.addon': 'src/<%= fileName %>.addon.ts',
  },
  externals: 'self-contained',
})
`

const INDEX_TS = `export { <%= className %>Addon, default } from './<%= fileName %>.addon.js'
`

const ADDON_TS = `/**
 * <%= displayName %> — generated addon skeleton.
 *
 * Replace this scaffold with your real implementation. The default
 * \`onInitialize\` registers no capabilities, so the addon loads cleanly
 * but does nothing until you wire it up.
 *
 * Common next steps:
 *   1. Pick capabilities (\`dominevo develop list-caps\` / \`find-example\`).
 *   2. Implement a provider conforming to the cap's \`InferProvider\`.
 *   3. Return them from \`onInitialize\` and declare names in
 *      \`package.json\` → \`dominevo.addons[0].capabilities\`.
 *   4. \`dominevo deploy packages/addon-<%= fileName %>\`.
 */
import { BaseAddon, type ProviderRegistration } from '@dominevo/types'

// An addon has no settings page of its own (D1007). What an operator
// configures is an integration INSTANCE (scaffold kind device-integration,
// service-integration or exporter); a per-device setting lives in
// ctx.settings.*DeviceStore. A setting that belongs to a capability this
// addon provides is SCOPED (D986): list the capability in
// scopedSettingsCapabilities(), return its form from clusterSettingsSchema(cap)
// or nodeSettingsSchema(cap), and read/write it through this.clusterSettings(cap,
// schema) / this.nodeSettings(cap, schema). No on/off switch: the capability
// toggle is an addon's ONE enable (D777).
type <%= className %>Config = Readonly<Record<string, never>>

const DEFAULTS: <%= className %>Config = {}

export class <%= className %>Addon extends BaseAddon<<%= className %>Config> {
  constructor() {
    super({ ...DEFAULTS })
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    this.ctx.logger.info('<%= displayNameTs %> addon initialized')
    return []
  }
}

export default <%= className %>Addon
`
