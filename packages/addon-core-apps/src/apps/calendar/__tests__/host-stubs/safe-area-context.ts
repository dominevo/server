/** Stand-in for the host's safe-area module: no insets. */
export const useSafeAreaInsets = (): { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number } => ({ top: 0, bottom: 0, left: 0, right: 0 })
