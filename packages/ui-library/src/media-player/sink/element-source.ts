/** Gives a media source to the element that plays it, and takes it back. */

/**
 * The source itself, wherever the browser takes one: in a page from a file, as in an app, WebKit
 * refuses the address of a source at once (`media 4`). The others only take the address.
 * @returns takes it back.
 */
export function giveSource(source: MediaSource, element: HTMLMediaElement): () => void {
  // A managed source is refused by an element that could be sent to another device.
  element.disableRemotePlayback = true
  const address = handOver(source, element)
  return () => {
    if (address === null) element.srcObject = null
    else URL.revokeObjectURL(address)
    element.removeAttribute('src')
    element.load()
  }
}

/** @returns the address, when one was needed. */
function handOver(source: MediaSource, element: HTMLMediaElement): string | null {
  try {
    element.srcObject = source
    return null
  } catch {
    const address = URL.createObjectURL(source)
    element.src = address
    return address
  }
}
