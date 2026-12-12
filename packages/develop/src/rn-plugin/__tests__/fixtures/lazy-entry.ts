export const hostApi = 2

/** A bundled dependency's dev/prod switch: a browser has no global `process`. */
export const MODE: string | undefined = process.env.NODE_ENV

/** A host module loaded on first use, the way a plugin guards a native module a binary may lack. */
export function loadOrientation(): Promise<unknown> {
  return import('expo-screen-orientation')
}

export default function Root(): null {
  return null
}
