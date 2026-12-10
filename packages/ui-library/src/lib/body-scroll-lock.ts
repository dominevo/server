/**
 * Locks the page's own scroll while a modal surface is open. Counted, so a
 * dialog that opens a sheet (and closes it first) never unlocks the page under
 * the dialog that is still open.
 */
let locks = 0
let previous = ''

export function lockBodyScroll(): () => void {
  if (typeof document === 'undefined') return () => undefined
  if (locks === 0) {
    previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  locks += 1
  let released = false
  return () => {
    if (released) return
    released = true
    locks -= 1
    if (locks === 0) document.body.style.overflow = previous
  }
}
