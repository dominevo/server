/** In-memory stand-in for the host's async-storage, for the plugin's specs (the host provides the real one). */
const store = new Map<string, string>()

/** Each spec starts on a device that stored nothing. */
export function resetAsyncStorage(): void {
  store.clear()
}

const AsyncStorage = {
  getItem: async (key: string): Promise<string | null> => store.get(key) ?? null,
  setItem: async (key: string, value: string): Promise<void> => {
    store.set(key, value)
  },
  removeItem: async (key: string): Promise<void> => {
    store.delete(key)
  },
}

export default AsyncStorage
