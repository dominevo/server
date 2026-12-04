/**
 * media-background-flush — the progress write that must not wait for an unmount.
 *
 * A phone that is locked, backgrounded or killed never runs the player's
 * cleanup, and a browser tab that is hidden may be discarded: the position is
 * written the moment the app leaves the foreground. Native listens to
 * `AppState`, web to `visibilitychange`; both are injected so each branch is a
 * plain unit.
 */
export interface AppStateSource {
  readonly addEventListener: (
    type: 'change',
    listener: (state: string) => void,
  ) => { readonly remove: () => void }
}

export interface VisibilitySource {
  readonly visibilityState: string
  readonly addEventListener: (type: 'visibilitychange', listener: () => void) => void
  readonly removeEventListener: (type: 'visibilitychange', listener: () => void) => void
}

export interface BackgroundFlushDeps {
  readonly appState: AppStateSource
  /** The `document`, or null off-browser. */
  readonly document: VisibilitySource | null
  readonly flush: () => void
}

/** Subscribes; returns the unsubscribe. */
export function bindBackgroundFlush(deps: BackgroundFlushDeps): () => void {
  const native = deps.appState.addEventListener('change', (state) => {
    if (state === 'background' || state === 'inactive') deps.flush()
  })
  const doc = deps.document
  const onVisibility = (): void => {
    if (doc !== null && doc.visibilityState === 'hidden') deps.flush()
  }
  doc?.addEventListener('visibilitychange', onVisibility)
  return () => {
    native.remove()
    doc?.removeEventListener('visibilitychange', onVisibility)
  }
}
