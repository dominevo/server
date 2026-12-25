/** Stands for the host's `react-native` where a spec does not mock it: only what a module reads when it loads. */
export const Platform = { OS: 'web' }
export const StyleSheet = { create: <T>(styles: T): T => styles }
