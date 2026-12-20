import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { asRecord, readJsonFile } from '../workspace.js'
import type { ScaffoldKind, ScaffoldTarget } from '../types.js'

/**
 * What differs between a package scaffolded inside the workspace and one that
 * is its own repository (`target: 'standalone'`), and what `app-page` adds.
 * The generated text lives here; `addon.ts` only assembles it.
 */

/** The vite lib preset, copied verbatim into a standalone scaffold. */
export function readVitePreset(): string {
  const file = fileURLToPath(new URL('../../templates/vite-lib.preset.ts.txt', import.meta.url))
  return fs.readFileSync(file, 'utf8')
}

/** The version a workspace package publishes at; `*` when the workspace does not carry it. */
export function workspacePackageVersion(workspaceRoot: string, packageDir: string): string {
  const pkg = readJsonFile(path.join(workspaceRoot, 'packages', packageDir, 'package.json'))
  const version = asRecord(pkg)?.['version']
  return typeof version === 'string' ? version : '*'
}

export interface PackageVersions {
  readonly types: string
  readonly uiLibrary: string
  readonly viewerKit: string
  readonly develop: string
}

/**
 * The first release that carries D1116 (`AddonPageDeclaration.utilitiesCss`,
 * `theme-reference.css`, Toast). A checkout's version is not a published floor:
 * a page scaffolded from an older checkout must still ask for a host that has these.
 */
export const TYPES_FLOOR = '0.1.20'
export const UI_LIBRARY_FLOOR = '0.1.14'
export const VIEWER_KIT_FLOOR = '0.1.12'
export const DEVELOP_FLOOR = '0.1.0'

function parts3(version: string): readonly number[] {
  return version.split('.').map((part) => Number.parseInt(part, 10) || 0)
}

/** max(version, floor); an unknown version (`*`) is the floor. */
export function atLeast(version: string, floor: string): string {
  if (version === '*') return floor
  const a = parts3(version)
  const b = parts3(floor)
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff > 0 ? version : floor
  }
  return version
}

function caret(version: string): string {
  return `^${version}`
}

/** Indent every line after the first, so a JSON block drops into a template. */
function jsonBlock(value: unknown, pad: string): string {
  return JSON.stringify(value, null, 2).split('\n').join(`\n${pad}`)
}

export interface PackageJsonParts {
  readonly packageName: string
  readonly scripts: string
  readonly peerDependencies: string
  readonly dependencies: string
  readonly devDependencies: string
  readonly files: string
  readonly pagesField: string
}

export function packageJsonParts(options: {
  readonly fileName: string
  readonly displayName: string
  readonly target: ScaffoldTarget
  readonly kind: ScaffoldKind
  /** The addon also ships a React Native app (`native-app`, or `app-page` with `native`). */
  readonly native?: boolean
  readonly versions: PackageVersions
}): PackageJsonParts {
  const { fileName, displayName, target, kind, versions } = options
  const standalone = target === 'standalone'
  const page = kind === 'app-page'
  const native = kind === 'native-app' || options.native === true
  const typesRange = standalone ? caret(versions.types) : '*'
  const uiRange = standalone ? caret(versions.uiLibrary) : '*'

  const pageBuild = page
    ? standalone
      ? 'vite build && vite build -c vite.page.config.ts && npm run build:css'
      : 'vite build && vite build -c vite.page.config.ts'
    : 'vite build'
  const appBuild = standalone
    ? 'dominevo-develop build-rn-plugin src/rn-app/index.tsx dist/rn-app'
    : 'tsx ../../scripts/build-rn-plugin.ts src/rn-app/index.tsx dist/rn-app'
  const build = native ? `${pageBuild} && npm run build:app` : pageBuild

  const scripts: Record<string, string> = {
    build,
    ...(page
      ? {
          'build:server': 'vite build',
          'build:page': 'vite build -c vite.page.config.ts',
        }
      : {}),
    ...(page && standalone
      ? {
          'build:css': 'tailwindcss -i src/page.utilities.css -o dist/page.utilities.css',
        }
      : {}),
    ...(page ? { 'dev:page': 'vite -c vite.page.config.ts' } : {}),
    ...(native ? { 'build:app': appBuild } : {}),
    typecheck: 'tsc --noEmit',
    test: 'vitest run',
    ...(standalone ? { deploy: 'dominevo deploy .' } : {}),
  }

  const peer: Record<string, string> = {
    '@dominevo/types': typesRange,
    ...(page ? { '@dominevo/ui-library': uiRange, react: '>=18', 'react-dom': '>=18' } : {}),
  }
  const devDeps: Record<string, string> = {
    '@dominevo/types': typesRange,
    ...(native
      ? {
          '@dominevo/viewer-kit': standalone ? caret(versions.viewerKit) : '*',
          '@dominevo/develop': standalone ? caret(versions.develop) : '*',
          '@types/node': '^24.0.0',
          '@types/react': '^19.0.0',
          react: '^19.0.0',
        }
      : {}),
    typescript: '~6.0.3',
    vite: '^8.0.11',
    vitest: '^3.0.0',
    ...(page
      ? {
          '@dominevo/ui-library': uiRange,
          '@module-federation/vite': '^1.16.9',
          '@types/react': '^19.0.0',
          '@types/react-dom': '^19.0.0',
          '@vitejs/plugin-react': '^6.0.2',
          react: '^19.0.0',
          'react-dom': '^19.0.0',
          ...(standalone
            ? { '@tailwindcss/cli': '^4.2.0', tailwindcss: '^4.2.0' }
            : { '@tailwindcss/vite': '^4.2.0', tailwindcss: '^4.2.0' }),
        }
      : {}),
  }

  const files = ['dist', ...(page || native ? ['i18n'] : []), 'README.md', 'CHANGELOG.md']

  return {
    packageName: standalone ? `dominevo-addon-${fileName}` : `@dominevo/addon-${fileName}`,
    scripts: jsonBlock(scripts, '  '),
    peerDependencies: jsonBlock(peer, '  '),
    dependencies: jsonBlock({ zod: '^4.3.6' }, '  '),
    devDependencies: jsonBlock(devDeps, '  '),
    files: jsonBlock(files, '  '),
    pagesField: page
      ? `,\n        "pages": ${jsonBlock(
          [
            {
              id: fileName,
              label: displayName,
              icon: 'layout-dashboard',
              path: `/addon/${fileName}`,
              remoteName: remoteNameOf(fileName),
              bundle: 'remoteEntry.js',
              section: 'system',
              ...(standalone ? { utilitiesCss: 'dist/page.utilities.css' } : {}),
            },
          ],
          '        ',
        )}`
      : '',
  }
}

/** A Module Federation remote name: snake_case, no hyphen. */
export function remoteNameOf(fileName: string): string {
  return `addon_${fileName.replace(/-/g, '_')}_page`
}

export const STANDALONE_TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2023",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2023"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "declaration": false,
    "noEmit": true
  },
  "include": ["src/**/*"],
  "exclude": ["dist", "node_modules"]
}
`

export const STANDALONE_PAGE_TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2023",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "declaration": false,
    "noEmit": true
  },
  "include": ["src/**/*"],
  "exclude": ["dist", "node_modules"]
}
`

export const WORKSPACE_PAGE_TSCONFIG = `{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "resolveJsonModule": true,
    "declaration": false,
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "noEmit": true
  },
  "include": ["src/**/*"],
  "exclude": ["dist", "node_modules"]
}
`

export const STANDALONE_VITE_CONFIG = `import { buildLibPreset } from './tools/vite-lib.preset.ts'

export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    '<%= fileName %>.addon': 'src/<%= fileName %>.addon.ts',
  },
  externals: 'self-contained',
})
`

export const GITIGNORE = `node_modules
dist
*.log
.DS_Store
`

export const STANDALONE_README = `# <%= displayName %>

<%= description %>

A Dominevo addon in its own repository (scaffolded with \`target: standalone\`).

## Dev loop

\`\`\`bash
npm install
npm run build          # server bundle + page remote<%= cssNote %>
npm run typecheck
npm run deploy         # \`dominevo deploy .\` to your hub (log in first: \`dominevo login <host>\`)
\`\`\`

Editing \`src\` changes nothing on a node until you deploy: the hub loads the
addon from its own copy. After a deploy, confirm the new code is the code running
(the addon's boot log line, or toggle the behaviour and watch the effect).

Validate the manifest from a Dominevo checkout:
\`dominevo develop validate /absolute/path/to/this/repo\`.

\`@dominevo/types\` and \`@dominevo/ui-library\` are peer dependencies: the host
provides them at run time, so keep the ranges at the version of the hub you target.
`
