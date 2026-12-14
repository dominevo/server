/**
 * The admin UI has no browser-side logger, so the settings form reports what a Save
 * skipped at debug level on the console (never `console.log`).
 */
export function logDroppedKeys(scope: string): (keys: readonly string[]) => void {
  return (keys) => {
    console.debug(`[settings-form] ${scope}: no writer owns ${keys.join(', ')}; skipped on Save`)
  }
}
