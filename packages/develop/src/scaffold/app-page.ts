/**
 * Templates of the `app-page` kind: a server entry that offers a page and an app
 * to the shell, the page remote (Module Federation), and the proxy stub through
 * `ctx.dataPlane.proxy` (D1115). Nothing here is workspace-specific except the
 * placeholders the caller fills (`tailwindImport`, `tailwindPlugin`, `cssImport`).
 */

export const APP_PAGE_ADDON_TS = `/**
 * <%= displayName %> — a page and an app in the shell, plus a proxy to the
 * operator's own backend.
 *
 * - \`PAGES\` mirrors the manifest \`pages[]\` entry (\`addon-pages-source\`).
 * - \`app-source\` offers the page as an app in the shell drawer (D1096).
 * - \`ctx.dataPlane.proxy\` reaches the backend at \`/addon/<%= fileName %>/backend/*\`
 *   behind the hub's auth; the framework judges every resolved address (D1115).
 */
import {
  BaseAddon,
  addonPagesSourceCapability,
  appSourceCapability,
  type AddonPageDeclaration,
  type IAddonPageProvider,
  type IAppSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
<%= appImports %>import { <%= appImport %> } from './app-source.js'

/** URL namespace of the proxy: \`/addon/<%= fileName %>/backend/*\`. */
export const BACKEND_PREFIX = 'backend'

export const PAGES: readonly AddonPageDeclaration[] = [
  {
    id: '<%= fileName %>',
    label: '<%= displayNameTs %>',
    icon: 'layout-dashboard',
    path: '/addon/<%= fileName %>',
    remoteName: '<%= remoteName %>',
    bundle: 'remoteEntry.js',
    section: 'system',<%= utilitiesCssField %>
  },
]

interface <%= className %>Config {
  /** Base URL of the backend the page talks to; empty = not configured (503). */
  readonly backendUrl: string
}

const DEFAULTS: <%= className %>Config = { backendUrl: '' }

export class <%= className %>Addon extends BaseAddon<<%= className %>Config> {
  constructor() {
    super({ ...DEFAULTS })
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const pages: IAddonPageProvider = { id: '<%= fileName %>', listPages: () => PAGES }
    const apps: IAppSourceProvider = { listApps: async () => <%= appCall %> }

    await this.ctx.dataPlane?.proxy({
      prefix: BACKEND_PREFIX,
      access: 'authenticated',
      // Read on every request, so a settings change applies at once.
      target: () => {
        const url = this.config.backendUrl.trim()
        return url === '' ? null : url
      },
    })

    this.ctx.logger.info('<%= displayNameTs %> addon initialized')
    return [
      { capability: addonPagesSourceCapability, provider: pages },
      { capability: appSourceCapability, provider: apps },
    ]
  }
}

export default <%= className %>Addon
`

export const APP_SOURCE_TS = `/**
 * The page as an app in the shell drawer (\`app-source\`, D1096). The label is an
 * i18n key (catalog \`i18n/<lang>.json\`) with an English fallback.
 */
import type { AppDeclaration } from '@dominevo/types'

export const APP_ID = '<%= fileName %>'

export function buildApp(): AppDeclaration {
  return {
    id: APP_ID,
    label: { key: 'apps.<%= fileName %>', fallback: '<%= displayNameTs %>' },
    icon: { kind: 'glyph', name: 'layout-dashboard' },
    entry: { kind: 'addon-page', pageId: APP_ID },
    reach: { kind: 'hub' },
    adminOnly: true,
    nav: [
      {
        id: APP_ID,
        label: null,
        items: [
          {
            id: APP_ID,
            label: { key: 'apps.<%= fileName %>', fallback: '<%= displayNameTs %>' },
            icon: 'layout-dashboard',
            path: '/addon/<%= fileName %>',
          },
        ],
      },
    ],
    takesSharedSearch: false,
    settings: null,
  }
}
`

export const APP_PAGE_TSX = `/// <reference types="vite/client" />
<%= cssImport %>import { type AddonPageProps, EmptyState, mountAddonPage } from '@dominevo/ui-library'
import { useT } from './i18n/index.js'

/**
 * <%= displayName %> — federated addon page. The host mounts the default export;
 * the backend is reached at \`/addon/<%= fileName %>/backend/*\` (see the addon's proxy).
 */
export default function <%= className %>Page(_props: AddonPageProps) {
  const { t } = useT()
  return (
    <div className="p-4">
      <EmptyState title={t('page.title')} description={t('page.hint')} />
    </div>
  )
}

if (import.meta.env?.DEV && document.getElementById('root')) {
  // i18n-ignore: dev-only standalone shell, never shown in the hub
  mountAddonPage(<%= className %>Page, { title: '<%= displayNameTs %>' })
}
`

export const APP_PAGE_I18N_INDEX = `import { createAddonI18n } from '@dominevo/ui-library'
import en from './en.json'
import it from './it.json'

/** Strings of the page (namespace = addon id). */
export const { useT, Trans, translate } = createAddonI18n('<%= fileName %>', { en, it })
`

export const PAGE_EN_JSON = `{
  "page": {
    "title": "<%= displayNameJson %>",
    "hint": "Replace this page with your own."
  }
}
`

export const PAGE_IT_JSON = `{
  "page": {
    "title": "<%= displayNameJson %>",
    "hint": "Sostituisci questa pagina con la tua."
  }
}
`

export const MANIFEST_EN_JSON = `{
  "manifest.<%= fileName %>.name": "<%= displayNameJson %>",
  "manifest.<%= fileName %>.description": "<%= descriptionJson %>",
  "apps.<%= fileName %>": "<%= displayNameJson %>"
}
`

export const MANIFEST_IT_JSON = `{
  "manifest.<%= fileName %>.name": "<%= displayNameJson %>",
  "manifest.<%= fileName %>.description": "<%= descriptionJson %>",
  "apps.<%= fileName %>": "<%= displayNameJson %>"
}
`

export const PAGE_INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title><%= displayNameHtml %> — Dev</title>
  <script type="module" src="/src/page.tsx"></script>
</head>
<body>
  <div id="root"></div>
</body>
</html>
`

export const VITE_ENV_D_TS = `/// <reference types="vite/client" />
`

export const PAGE_VITE_CONFIG = `import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
<%= tailwindImport %>import { federation } from '@module-federation/vite'

/**
 * <%= displayName %> page bundle: a Module Federation remote at \`dist/remoteEntry.js\`.
 * \`./page\` resolves to \`src/page.tsx\`; the host \`<AddonPageLoader>\` mounts it at
 * \`/addon/<%= fileName %>\`. The server bundle is built by \`vite.config.ts\`; this config
 * only appends the page, so \`emptyOutDir\` is false.
 *
 * The host provides react, the tRPC client and ui-library as shared singletons
 * (\`import: false\`): the remote never bundles them.
 */
export default defineConfig({
  plugins: [
    react(),
<%= tailwindPlugin %>    federation({
      name: '<%= remoteName %>',
      filename: 'remoteEntry.js',
      dts: false,
      exposes: { './page': './src/page.tsx' },
      shared: {
        react: { singleton: true, requiredVersion: false, import: false },
        'react-dom': { singleton: true, requiredVersion: false, import: false },
        'react-dom/client': { singleton: true, requiredVersion: false, import: false },
        'react/jsx-runtime': { singleton: true, requiredVersion: false, import: false },
        '@tanstack/react-query': { singleton: true, requiredVersion: false, import: false },
        '@trpc/client': { singleton: true, requiredVersion: false, import: false },
        '@trpc/react-query': { singleton: true, requiredVersion: false, import: false },
        '@dominevo/ui-library': {
          singleton: true,
          requiredVersion: '>=<%= uiLibraryVersion %>',
          import: false,
        },
        '@dominevo/sdk': { singleton: true, requiredVersion: false, import: false },
        '@dominevo/types': { singleton: true, requiredVersion: false, import: false },
        '@module-federation/runtime': { singleton: true, requiredVersion: false, import: false },
      },
    }),
  ],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  base: '/api/addon-pages/<%= fileName %>/',
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: false,
    minify: true,
    lib: { entry: 'src/page.tsx', formats: ['es'], fileName: () => '_stub.js' },
  },
  server: {
    port: 3100,
    proxy: {
      '/trpc': { target: 'https://localhost:4443', ws: true, secure: false },
      '/api': { target: 'https://localhost:4443', secure: false },
    },
  },
})
`

/** The CSS entry of a page built outside the monorepo (D1116). */
export const UTILITIES_CSS_ENTRY = `@layer theme, base, components, utilities;
@import "tailwindcss/utilities.css" layer(utilities);
@reference "@dominevo/ui-library/theme-reference.css";
`

export const WORKSPACE_INDEX_CSS = `@import "tailwindcss";
@import "@dominevo/ui-library/tailwind/dominevo-theme.css";
`
