/** What a person does that a browser takes for a wish to hear something. */
const TOUCHES = ['pointerup', 'touchend', 'click', 'keydown'] as const

/** One touch is several events, and only some of them count for the browser: each is told until `signal`. */
export function onTouches(signal: AbortSignal, touched: () => void): void {
  for (const touch of TOUCHES) {
    // Before the page does anything with it, which may be to stop it.
    document.addEventListener(touch, touched, { signal, capture: true })
  }
}
