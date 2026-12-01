/**
 * The utilities-only stylesheet of an addon page from a STANDALONE repository
 * (D1116). The admin-ui Tailwind build scans every page package of this
 * repository (D747); a page from anywhere else has no classes in the host
 * stylesheet, so it ships a Tailwind-utilities-only file the host loads before
 * mounting the page.
 *
 * Never blocks a page: a stylesheet that errors or does not answer within
 * `UTILITIES_CSS_TIMEOUT_MS` is logged and the page mounts unstyled.
 */
import type { IScopedLogger } from '@dominevo/types'
import { SCANNED_ADDON_PAGE_PACKAGES } from './scanned-addon-page-packages.generated'

/** How long a page waits for its stylesheet before mounting without it. */
export const UTILITIES_CSS_TIMEOUT_MS = 8_000

/** The slice of a logger this module needs. */
export type PageCssLogger = Pick<IScopedLogger, 'warn'>

/** Package directory of an addon id (`model-studio` → `addon-model-studio`). */
function packageOf(addonId: string): string {
  return `addon-${addonId}`
}

/** True when the host's Tailwind build already scans this addon's page package. */
export function isScannedByHost(addonId: string): boolean {
  return SCANNED_ADDON_PAGE_PACKAGES.includes(packageOf(addonId))
}

/**
 * The URL to load for a page, or `undefined` when the page declares none or its
 * package is scanned by the host (a scanned page stays on D747).
 */
export function utilitiesCssToLoad(
  addonId: string,
  utilitiesCssUrl: string | undefined,
): string | undefined {
  if (utilitiesCssUrl === undefined || utilitiesCssUrl === '') return undefined
  return isScannedByHost(addonId) ? undefined : utilitiesCssUrl
}

const LINK_ATTRIBUTE = 'data-addon-page-css'
/** One load per package, shared by every page and visit, keyed by the URL it loaded. */
interface InflightLoad {
  readonly url: string
  readonly promise: Promise<void>
}
const inflight = new Map<string, InflightLoad>()

/**
 * Inject `<link rel="stylesheet" href=url>` once per package and resolve when it
 * has loaded — or failed, or timed out: this promise never rejects.
 */
export function ensureUtilitiesCss(
  addonId: string,
  url: string,
  logger: PageCssLogger,
  timeoutMs: number = UTILITIES_CSS_TIMEOUT_MS,
): Promise<void> {
  const shared = inflight.get(addonId)
  if (shared?.url === url) return shared.promise
  // A redeploy changed the stylesheet hash: drop the old link, load the new one.
  if (shared) {
    for (const old of document.head.querySelectorAll(`link[${LINK_ATTRIBUTE}]`)) {
      if (old.getAttribute(LINK_ATTRIBUTE) === addonId) old.remove()
    }
    inflight.delete(addonId)
  }

  const promise = new Promise<void>((resolve) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = url
    link.setAttribute(LINK_ATTRIBUTE, addonId)

    let timer: ReturnType<typeof setTimeout> | undefined
    const settle = (failure: string | null): void => {
      if (timer !== undefined) clearTimeout(timer)
      link.onload = null
      link.onerror = null
      if (failure !== null) {
        logger.warn(`addon page stylesheet ${failure}; the page mounts without it`, {
          meta: { addonId, url },
        })
        // A later visit may find it healthy: drop the failed link and the memo.
        link.remove()
        if (inflight.get(addonId)?.url === url) inflight.delete(addonId)
      }
      resolve()
    }
    link.onload = () => settle(null)
    link.onerror = () => settle('failed to load')
    timer = setTimeout(() => settle('did not load in time'), timeoutMs)
    document.head.appendChild(link)
  })
  inflight.set(addonId, { url, promise })
  return promise
}

/** Test seam: forget what was injected. */
export function resetUtilitiesCssForTests(): void {
  inflight.clear()
  for (const link of document.head.querySelectorAll(`link[${LINK_ATTRIBUTE}]`)) link.remove()
}
