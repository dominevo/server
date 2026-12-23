/** Stand-in for the host's navigation: a spec that mounts a screen replaces it with the fake host's. */
export const useNavigation = (): { readonly navigate: () => void; readonly goBack: () => void } => ({ navigate: () => undefined, goBack: () => undefined })
