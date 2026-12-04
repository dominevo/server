/** The slice of the host's kit the data layer reads at import time, for specs that do not render (the host provides the real one). */
export const useKitLanguage = (): { readonly preference: string; readonly resolved: string } => ({
  preference: 'en',
  resolved: 'en',
})
export const useKitMediaOrigin = (): {
  readonly origin: string | null
  readonly ready: boolean
} => ({
  origin: null,
  ready: true,
})
export const useAuthHeaders = (): ((url: string) => undefined) => () => undefined
export const useCapClient = (): never => {
  throw new Error('useCapClient is mocked by the specs that call it')
}
