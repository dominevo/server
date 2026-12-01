/**
 * AddonPageLoader — admin-ui side of the addon-pages system.
 *
 * Backed by Module Federation (`@module-federation/runtime`). Every page
 * addon publishes a remote at `dist/remoteEntry.js` (built by its
 * `vite.config.ts` with the `federation()` plugin). At runtime we fetch
 * the public list of addon-contributed pages via
 * `useAddonPagesListPages()`, register the remote (`registerRemotes`)
 * once per `remoteName`, then resolve the page component by loading
 * the exposed `./page` module (`loadRemote`) whose default export is
 * the React component.
 *
 * The shared MF runtime is initialized once via `ensureMfHostInit()`
 * (also used by `<WidgetRegistryProvider>`); both kinds of remote
 * inherit the host's React, react-query, tRPC, and workspace packages.
 */
import { useState, useEffect, useMemo, type ComponentType } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { registerRemotes, loadRemote, getInstance } from '@module-federation/runtime'
import type { AddonPageInfo as ServerAddonPageInfo } from '@dominevo/types'
import type { System } from '@dominevo/sdk'
import {
  useAddonPagesListPages,
  useSystem,
  ensureMfHostInit,
  uiLibraryVersion,
} from '@dominevo/ui-library'
import { hubPath } from '../lib/mount'
import { useTranslation } from 'react-i18next'
import {
  declaredUiLibraryRanges,
  uiLibraryRequirementProblem,
  type UiLibraryRequirementProblem,
} from './page-ui-library-requirement'
import {
  ensureUtilitiesCss,
  utilitiesCssToLoad,
  type PageCssLogger,
} from './addon-page-utilities-css'
import { AddonPageBoundary, AddonPageError, AddonPageLoading } from './AddonPageFrame'

/**
 * Props passed to dynamically loaded addon page components.
 * Uses the unified `System.trpcClient` type directly to avoid cross-package
 * @trpc/client version mismatches.
 */
interface AddonPageRenderProps {
  readonly trpc: System['trpcClient']
  readonly theme: { readonly isDark: boolean }
  readonly navigate: (path: string) => void
}

import { flattenPages, type AddonPageInfo } from '../lib/addon-pages-flatten'

export { flattenPages, type AddonPageInfo }

/**
 * How long a page may stay on its loading skeleton — the pages list pending, or
 * the remote's entry not answering — before it becomes a message in the frame.
 */
export const ADDON_PAGE_LOAD_TIMEOUT_MS = 20_000

/** `true` once `pending` has held for `ms`; resets when it clears. */
function useDeadlinePassed(pending: boolean, ms: number): boolean {
  const [passed, setPassed] = useState(false)
  useEffect(() => {
    if (!pending) {
      setPassed(false)
      return undefined
    }
    const timer = setTimeout(() => setPassed(true), ms)
    return () => clearTimeout(timer)
  }, [pending, ms])
  return passed
}

/** Process-global cache for resolved page components, keyed by `remoteName`. */
const pageComponentCache = new Map<string, ComponentType<AddonPageRenderProps>>()
const pageInflight = new Map<string, Promise<ComponentType<AddonPageRenderProps>>>()
const registeredRemotes = new Set<string>()

interface RemotePageModule {
  readonly default: ComponentType<AddonPageRenderProps>
}

function isRemotePageModule(value: unknown): value is RemotePageModule {
  if (!value || typeof value !== 'object') return false
  const def = (value as { default?: unknown }).default
  return typeof def === 'function'
}

/**
 * The remote's ui-library requirement against the host's. Page remotes share the
 * host's ui-library, so an older host cannot serve a page built against a newer
 * one: say that, never crash.
 */
/** The host's ui-library is older than the page's declared minimum. */
class HostTooOldError extends Error {
  constructor(readonly problem: UiLibraryRequirementProblem) {
    super(`ui-library ${problem.host} is older than the ${problem.required} this page requires`)
  }
}

function throwIfHostTooOld(remoteName: string): void {
  const shareScopeMap = getInstance()?.shareScopeMap
  if (!shareScopeMap) return
  const problem = uiLibraryRequirementProblem(
    uiLibraryVersion,
    declaredUiLibraryRanges(shareScopeMap, remoteName),
  )
  if (problem === null) return
  throw new HostTooOldError(problem)
}

/** Where a page's stylesheet problems go: the browser console, like the page frame's. */
const pageCssLogger: PageCssLogger = {
  warn: (message, extras) => console.warn(`[addon-page] ${message}`, extras?.meta),
}

/** The stylesheet a page needs before it mounts, when its package is not scanned by the host (D1116). */
interface PageStylesheet {
  readonly addonId: string
  readonly url: string
}

async function loadRemotePage(
  remoteName: string,
  entryUrl: string,
  stylesheet?: PageStylesheet,
): Promise<ComponentType<AddonPageRenderProps>> {
  const cached = pageComponentCache.get(remoteName)
  if (cached) return cached
  const inflight = pageInflight.get(remoteName)
  if (inflight) return inflight

  if (!registeredRemotes.has(remoteName)) {
    ensureMfHostInit()
    // The aggregator stamps `bundleUrl` relative to the hub ROOT; under a
    // path-mounted relay it has to go back under the page's mount.
    registerRemotes([{ name: remoteName, entry: hubPath(entryUrl), type: 'module' }], {
      force: false,
    })
    registeredRemotes.add(remoteName)
  }

  // Settles on load, error or timeout and never rejects: the page mounts either way.
  const stylesheetReady =
    stylesheet === undefined
      ? Promise.resolve()
      : ensureUtilitiesCss(stylesheet.addonId, hubPath(stylesheet.url), pageCssLogger)
  const promise = stylesheetReady
    .then(() => loadRemote<unknown>(`${remoteName}/page`))
    .then((mod): ComponentType<AddonPageRenderProps> => {
      throwIfHostTooOld(remoteName)
      if (!isRemotePageModule(mod)) {
        throw new Error(
          `Addon page remote ${remoteName} (${entryUrl}) does not expose a default React component on './page'`,
        )
      }
      pageComponentCache.set(remoteName, mod.default)
      pageInflight.delete(remoteName)
      return mod.default
    })
    .catch((err: unknown) => {
      pageInflight.delete(remoteName)
      // A page built for a newer ui-library often fails on a missing export
      // before it renders; the cause the operator can act on is the old host.
      throwIfHostTooOld(remoteName)
      throw err
    })
  pageInflight.set(remoteName, promise)
  return promise
}

export function AddonPageLoader() {
  const { t } = useTranslation()
  const { pagePath } = useParams<{ pagePath: string }>()
  const navigate = useNavigate()
  const system = useSystem()

  const {
    data: rawPages,
    isError: pagesFailed,
    error: pagesError,
  } = useAddonPagesListPages(undefined)
  const pages = useMemo<readonly AddonPageInfo[] | undefined>(
    () => (rawPages ? flattenPages(rawPages as readonly ServerAddonPageInfo[]) : undefined),
    [rawPages],
  )

  const page = pages?.find((p) => p.path === `/addon/${pagePath}`) // hub-path-ok: router path compare
  // Depend on remote identity, not the `page` object — `flattenPages` returns a
  // fresh object whenever the pages list refetches, and clearing PageComponent
  // on every identity change unmounted the remote page (draft state lost) even
  // when remoteName + bundleUrl were unchanged.
  const remoteName = page?.remoteName
  const bundleUrl = page?.bundleUrl
  const addonId = page?.addonId
  const stylesheetUrl =
    addonId === undefined ? undefined : utilitiesCssToLoad(addonId, page?.utilitiesCssUrl)
  const [PageComponent, setPageComponent] = useState<ComponentType<AddonPageRenderProps> | null>(
    null,
  )
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!remoteName || !bundleUrl) return
    setError(null)

    const cached = pageComponentCache.get(remoteName)
    if (cached) {
      setPageComponent(() => cached)
      return
    }

    setPageComponent(null)

    let cancelled = false
    const stylesheet =
      addonId !== undefined && stylesheetUrl !== undefined
        ? { addonId, url: stylesheetUrl }
        : undefined
    loadRemotePage(remoteName, bundleUrl, stylesheet)
      .then((Component) => {
        if (cancelled) return
        setPageComponent(() => Component)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const message =
          err instanceof HostTooOldError
            ? t('layouts.addonPageLoader.hostTooOld', {
                defaultValue:
                  'This page needs a newer admin UI (UI library {{required}} or later; this one has {{host}}). Update admin-ui.',
                required: err.problem.required,
                host: err.problem.host,
              })
            : err instanceof Error
              ? err.message
              : String(err)
        setError(message)
      })
    return () => {
      cancelled = true
    }
  }, [remoteName, bundleUrl, addonId, stylesheetUrl])

  const listStalled = useDeadlinePassed(!pages && !pagesFailed, ADDON_PAGE_LOAD_TIMEOUT_MS)
  const remoteStalled = useDeadlinePassed(
    page !== undefined && !PageComponent && !error,
    ADDON_PAGE_LOAD_TIMEOUT_MS,
  )

  if (!pages) {
    if (pagesFailed) {
      return (
        <AddonPageError
          message={
            pagesError?.message ??
            t('layouts.addonPageLoader.listFailed', 'The page list could not be loaded.')
          }
        />
      )
    }
    if (listStalled) {
      return (
        <AddonPageError
          message={t(
            'layouts.addonPageLoader.listStalled',
            'The hub did not send the page list. Try again in a moment.',
          )}
        />
      )
    }
    return <AddonPageLoading />
  }

  if (!page) {
    return (
      <div className="flex items-center justify-center h-full text-foreground-subtle">
        {t('layouts.addonPageLoader.addonPageNotFound', 'Addon page not found')}
      </div>
    )
  }

  if (error) return <AddonPageError message={error} />

  if (!PageComponent) {
    if (remoteStalled) {
      return (
        <AddonPageError
          message={t(
            'layouts.addonPageLoader.remoteStalled',
            'The page did not load. Its addon may be starting or unreachable.',
          )}
        />
      )
    }
    return <AddonPageLoading />
  }

  return (
    <AddonPageBoundary pageKey={page.remoteName}>
      <PageComponent
        trpc={system.trpcClient}
        theme={{ isDark: document.documentElement.classList.contains('dark') }}
        navigate={(path: string) => {
          // SPA navigation — never hard-reload the admin shell (basename-aware).
          navigate(path.startsWith('/') ? path : `/${path}`)
        }}
      />
    </AddonPageBoundary>
  )
}
