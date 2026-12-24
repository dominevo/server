/**
 * Asks before unsaved changes are left behind: a link, the back button, a closed tab.
 *
 * The app runs under `BrowserRouter`, which has no `useBlocker`. So while there is something to lose,
 * the two calls every link and every `navigate()` end in are held until the person answers, and a step
 * back is undone, then done again if they agree.
 */
import { useConfirm } from '@dominevo/ui-library'
import { useCallback, useContext, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { UNSAFE_NavigationContext } from 'react-router-dom'

/** Where the router keeps the place of an entry in the history. */
function placeOf(state: unknown): number | undefined {
  if (typeof state !== 'object' || state === null) return undefined
  const place: unknown = Reflect.get(state, 'idx')
  return typeof place === 'number' ? place : undefined
}

export interface LeaveGuard {
  /** Whether what was changed may be lost; asks only if there is something to lose. */
  readonly mayLeave: () => Promise<boolean>
  /** A navigation that was agreed on. */
  readonly leaving: (go: () => void) => void
}

export function useLeaveGuard(dirty: boolean): LeaveGuard {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { navigator } = useContext(UNSAFE_NavigationContext)
  const agreed = useRef(false)

  const mayLeave = useCallback(
    async () =>
      !dirty ||
      confirm({
        title: t('dashboards.edit.leave.title'),
        message: t('dashboards.edit.leave.message'),
        confirmLabel: t('dashboards.edit.leave.confirm'),
        cancelLabel: t('dashboards.edit.leave.stay'),
        variant: 'danger',
      }),
    [dirty, confirm, t],
  )
  const leaving = useCallback((go: () => void) => {
    agreed.current = true
    go()
  }, [])

  const ask = useRef(mayLeave)
  useEffect(() => {
    ask.current = mayLeave
  }, [mayLeave])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent): void => {
      if (!agreed.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  useEffect(() => {
    if (!dirty) return
    const { push, replace } = navigator
    const held =
      (go: typeof push): typeof push =>
      (...to) => {
        if (agreed.current) return go.apply(navigator, to)
        void ask.current().then((yes) => {
          if (yes) leaving(() => go.apply(navigator, to))
        })
      }
    Object.assign(navigator, { push: held(push), replace: held(replace) })
    return () => {
      Object.assign(navigator, { push, replace })
    }
  }, [dirty, navigator, leaving])

  useEffect(() => {
    if (!dirty) return
    const here = placeOf(window.history.state)
    let undoing = false
    let pending = 0
    const onStep = (event: PopStateEvent): void => {
      const there = placeOf(event.state)
      if (agreed.current || here === undefined || there === undefined) return
      // The router must not hear of a step nobody agreed on yet.
      event.stopImmediatePropagation()
      if (undoing) {
        undoing = false
        void ask.current().then((yes) => {
          if (yes) leaving(() => window.history.go(pending))
        })
        return
      }
      pending = there - here
      if (pending === 0) return
      undoing = true
      window.history.go(-pending)
    }
    window.addEventListener('popstate', onStep, { capture: true })
    return () => window.removeEventListener('popstate', onStep, { capture: true })
  }, [dirty, leaving])

  return { mayLeave, leaving }
}
