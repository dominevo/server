/**
 * CcuSession — what every section needs once a connected CCU is picked: the client, the CCU's id and
 * name, the reads the root shares (devices, programs) and the way to open a device from any section.
 */
import type { z } from 'zod'
import type { CcuDevicesResultSchema, CcuProgramsResult } from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'

export interface CcuRead<T> {
  readonly data: T | undefined
  readonly error: string | null
  readonly reload: () => void
}

export interface CcuSession {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly ccuName: string
  /** More than one CCU exists: a section names the one it shows. */
  readonly namesCcu: boolean
  readonly devices: CcuRead<z.infer<typeof CcuDevicesResultSchema>>
  readonly programs: CcuRead<CcuProgramsResult>
  /** Opens a device's sheet, from whichever section is showing. */
  readonly openDevice: (address: string) => void
}

/** A section's subtitle: the count, then the CCU's name when several exist. */
export function withCcuName(session: CcuSession, text: string): string {
  return session.namesCcu ? `${text} · ${session.ccuName}` : text
}
