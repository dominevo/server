/**
 * Which addresses the hub asks. A renderer names its own description and control addresses, so it
 * could name somebody else's: only plain HTTP on the very host that answered discovery is asked.
 */
function onHost(url: URL, host: string): boolean {
  return (
    url.protocol === 'http:' && url.hostname === host && url.username === '' && url.password === ''
  )
}

/** The announced description address, or `null` when it is not one on `host`. */
export function descriptionUrl(location: string, host: string): URL | null {
  if (!URL.canParse(location)) return null
  const url = new URL(location)
  return onHost(url, host) ? url : null
}

/** An address of the description, resolved against `base`; `null` when it leaves the host. */
export function resolveOnHost(base: URL, reference: string): URL | null {
  if (reference === '' || !URL.canParse(reference, base.href)) return null
  const url = new URL(reference, base)
  return onHost(url, base.hostname) ? url : null
}
