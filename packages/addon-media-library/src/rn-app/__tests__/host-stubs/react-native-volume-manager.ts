/** A volume manager with no native side, for specs. */
export async function getVolume(): Promise<{ readonly volume: number }> {
  return { volume: 0.5 }
}
export async function setVolume(
  _level: number,
  _opts: { readonly showUI: boolean },
): Promise<void> {}
