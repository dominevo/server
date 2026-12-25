/**
 * The change stamp of a file: its size and time as one opaque string, `null` when the machine gave no time.
 * Equal stamps mean nothing was SEEN to change (an SFTP time has one-second steps); a save compares content.
 */
export function fileStamp(size: number, modifiedAt: number | null | undefined): string | null {
  return modifiedAt === null || modifiedAt === undefined
    ? null
    : `${size.toString(16)}-${modifiedAt.toString(16)}`
}
