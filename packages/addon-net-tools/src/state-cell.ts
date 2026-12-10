/**
 * One durable value of the addon store, read and replaced whole. `BaseAddon.state()`
 * answers this shape; a spec hands in {@link memoryCell}.
 */
export interface StateCell<T> {
  get(): Promise<T>
  update(fn: (prev: T) => T): Promise<void>
}

/** An in-process cell for specs. */
export function memoryCell<T>(initial: T): StateCell<T> {
  let value = initial
  return {
    get: async () => value,
    update: async (fn) => {
      value = fn(value)
    },
  }
}
