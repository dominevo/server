/**
 * "<device> · <field>": the device is a link to its page (`DeviceLink`), the
 * field stays text. The one painting of a Customize cell that reads one field of
 * another device.
 */
import type { ReactNode } from 'react'
import { DeviceLink } from '../../DeviceLink'

export interface SourceOfNameProps {
  readonly deviceId: number | null | undefined
  readonly name: string
  readonly field: string
}

export function SourceOfName({ deviceId, name, field }: SourceOfNameProps): ReactNode {
  return (
    <>
      <DeviceLink deviceId={deviceId}>{name}</DeviceLink>
      {` · ${field}`}
    </>
  )
}
