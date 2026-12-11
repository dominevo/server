/** `rwxr-xr-x` from the permission bits of an SFTP mode; `null` when the server gave none. */
export function permissionsOfMode(mode: number | undefined): string | null {
  if (mode === undefined) return null
  const bit = (mask: number, ch: string): string => ((mode & mask) !== 0 ? ch : '-')
  const exec = (mask: number, special: number, lower: string, upper: string): string => {
    const x = (mode & mask) !== 0
    if ((mode & special) === 0) return x ? 'x' : '-'
    return x ? lower : upper
  }
  return (
    bit(0o400, 'r') +
    bit(0o200, 'w') +
    exec(0o100, 0o4000, 's', 'S') +
    bit(0o040, 'r') +
    bit(0o020, 'w') +
    exec(0o010, 0o2000, 's', 'S') +
    bit(0o004, 'r') +
    bit(0o002, 'w') +
    exec(0o001, 0o1000, 't', 'T')
  )
}
