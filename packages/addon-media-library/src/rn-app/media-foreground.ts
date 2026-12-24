/**
 * media-foreground — whether the app is in front of the person: the app state on a phone, the
 * tab's visibility in a browser. A page that re-reads something on an interval stops while it is
 * not, and nothing it claimed is kept alive by a screen nobody looks at.
 *
 * Pure apart from the two injected sources.
 */
export interface ForegroundAppState {
  readonly currentState?: string | null
  readonly addEventListener: (
    type: 'change',
    listener: (state: string) => void,
  ) => { readonly remove: () => void }
}

export interface ForegroundDocument {
  readonly visibilityState: string
  readonly addEventListener: (type: 'visibilitychange', listener: () => void) => void
  readonly removeEventListener: (type: 'visibilitychange', listener: () => void) => void
}

export interface ForegroundSources {
  readonly appState: ForegroundAppState
  /** The `document`, or null off-browser. */
  readonly document: ForegroundDocument | null
}

/** In front now: the app is active and, in a browser, the tab is the visible one. */
export function isForeground(sources: ForegroundSources, appState?: string | null): boolean {
  const state = appState ?? sources.appState.currentState ?? 'active'
  return (
    state === 'active' &&
    (sources.document === null || sources.document.visibilityState !== 'hidden')
  )
}

/** Tells `onChange` every time the app comes to the front or leaves it; returns the unsubscribe. */
export function bindForeground(
  sources: ForegroundSources,
  onChange: (foreground: boolean) => void,
): () => void {
  let appState: string | null = sources.appState.currentState ?? null
  const tell = (): void => onChange(isForeground(sources, appState))
  const native = sources.appState.addEventListener('change', (state) => {
    appState = state
    tell()
  })
  const doc = sources.document
  doc?.addEventListener('visibilitychange', tell)
  return () => {
    native.remove()
    doc?.removeEventListener('visibilitychange', tell)
  }
}
