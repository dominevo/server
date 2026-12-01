/**
 * One deep link into a settings form: `?section=<id>&field=<key>`.
 *
 * Settings forms load asynchronously and a section can sit behind a tab, so the
 * target is brought into view once it has rendered - a MutationObserver bounded
 * by unmount and by `SETTINGS_REVEAL_TIMEOUT_MS`. Sections carry
 * `data-settings-section` (the form builders), fields `data-settings-field`
 * (`FieldWrapper`); the revealed element gets a ring for `SETTINGS_HIGHLIGHT_MS`.
 * A `field` is looked up inside its section when the section is on the page, else
 * anywhere; when it never renders the section is revealed instead.
 */
import { useEffect } from 'react'

/** How long a linked-to element stays highlighted after it is scrolled into view. */
export const SETTINGS_HIGHLIGHT_MS = 2500
/** How long the hook waits for the target to render before giving up on the field. */
export const SETTINGS_REVEAL_TIMEOUT_MS = 10_000
const RING_CLASSES = ['ring-2', 'ring-primary/60'] as const

export interface SettingsTarget {
  readonly section: string | null
  readonly field: string | null
  /** Old section ids that moved: `{ old: 'new' }`. */
  readonly aliases?: Readonly<Record<string, string>>
}

function sectionElement(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-settings-section="${CSS.escape(id)}"]`)
}

/**
 * The element a target names right now, or `null` when it has not rendered. With a `field` the
 * field is wanted; `fallbackToSection` accepts the section when the field is not there.
 */
export function findSettingsTarget(
  root: ParentNode,
  target: SettingsTarget,
  fallbackToSection: boolean,
): HTMLElement | null {
  const sectionId =
    target.section === null ? null : (target.aliases?.[target.section] ?? target.section)
  const section = sectionId === null ? null : sectionElement(root, sectionId)
  if (target.field !== null) {
    const selector = `[data-settings-field="${CSS.escape(target.field)}"]`
    const field = (section ?? root).querySelector<HTMLElement>(selector)
    if (field !== null) return field
    return fallbackToSection ? section : null
  }
  return section
}

function reveal(el: HTMLElement): () => void {
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el.classList.add(...RING_CLASSES)
  const timer = setTimeout(() => el.classList.remove(...RING_CLASSES), SETTINGS_HIGHLIGHT_MS)
  return () => {
    clearTimeout(timer)
    el.classList.remove(...RING_CLASSES)
  }
}

/**
 * Bring `target` into view once it has rendered. `nonce` re-arms the link when the same target is
 * followed again (a navigation key).
 */
export function useScrollToSetting(target: SettingsTarget, nonce?: string): void {
  const { section, field, aliases } = target
  useEffect(() => {
    if (section === null && field === null) return
    const wanted: SettingsTarget = { section, field, ...(aliases !== undefined ? { aliases } : {}) }
    let undo: (() => void) | null = null
    let observer: MutationObserver | null = null
    let timeout: ReturnType<typeof setTimeout> | null = null

    const stop = (): void => {
      observer?.disconnect()
      observer = null
      if (timeout !== null) clearTimeout(timeout)
      timeout = null
    }
    const attempt = (fallbackToSection: boolean): boolean => {
      const el = findSettingsTarget(document, wanted, fallbackToSection)
      if (el === null) return false
      stop()
      undo = reveal(el)
      return true
    }

    if (attempt(false)) return () => undo?.()
    observer = new MutationObserver(() => {
      attempt(false)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    timeout = setTimeout(() => {
      if (!attempt(true)) stop()
    }, SETTINGS_REVEAL_TIMEOUT_MS)
    return () => {
      stop()
      undo?.()
    }
  }, [section, field, aliases, nonce])
}
