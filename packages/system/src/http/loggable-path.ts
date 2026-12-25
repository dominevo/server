/**
 * What a log may say about the address of a request: which plane of which addon, never the rest.
 * Behind the plane's name a public plane keeps its whole authority (a stream token, a signed link),
 * and a query may hold one anywhere.
 */
export function loggablePath(url: string | undefined): string {
  const [path = ''] = (url ?? '').split('?')
  const [root = '', space = '', addon = '', plane = '', ...rest] = path.split('/')
  if (space !== 'addon' || rest.length === 0) return path
  return `${[root, space, addon, plane].join('/')}/...`
}
