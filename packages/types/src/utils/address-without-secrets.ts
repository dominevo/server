/**
 * The address of a media file without what makes it work: no query, no login, no fragment. A signed
 * link carries its authority in the query, so what is left names the file and opens nothing. An id
 * that is not a web address is given back as it is.
 */
export function addressWithoutSecrets(address: string): string {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return address
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return address
  return `${url.origin}${url.pathname}`
}
