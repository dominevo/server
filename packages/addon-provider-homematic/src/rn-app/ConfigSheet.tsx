/**
 * ConfigSheet — the MASTER parameters of one CCU device channel: edit and save the ones that changed
 * (one confirmed write). A channel whose values cannot be read says why.
 */
import React, { useMemo, useState } from 'react'
import { SelectRow } from '@dominevo/viewer-kit'
import {
  DeviceConfigSchema,
  OkResultSchema,
  type CcuDeviceRow,
  type ConfigValue,
} from '../ccu/ccu-schemas.js'
import type { CcuTrpc } from '../ui/ccu-client.js'
import { parseEdit } from '../ui/param-edit.js'
import { useCcuData } from '../ui/use-ccu-data.js'
import { useCcuWrite } from './ccu-api.js'
import { ActionButton, Block, BlockSkeleton, CardRow, Muted, ReadWarning } from './CcuUi.js'
import { ParamEditor } from './FormUi.js'
import { SheetFrame } from './SheetFrame.js'
import { useCcuT } from './use-ccu-t.js'

export function ConfigSheet({
  trpc,
  integrationId,
  device,
  onClose,
}: {
  readonly trpc: CcuTrpc
  readonly integrationId: string
  readonly device: Pick<CcuDeviceRow, 'address' | 'name'>
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useCcuT()
  const write = useCcuWrite(trpc)
  const input = useMemo(
    () => ({ integrationId, address: device.address }),
    [integrationId, device.address],
  )
  const config = useCcuData(trpc, 'getCcuDeviceConfig', input, DeviceConfigSchema)
  const [picked, setPicked] = useState<string | null>(null)
  const [edits, setEdits] = useState<Readonly<Record<string, string | boolean>>>({})
  const [busy, setBusy] = useState(false)

  const channels = config.data?.channels ?? []
  const channel = channels.find((c) => c.channel === picked) ?? channels[0]

  const changes = useMemo(() => {
    const out: Record<string, ConfigValue> = {}
    for (const param of channel?.params ?? []) {
      const raw = edits[`${channel?.channel}/${param.parameter}`]
      if (raw === undefined) continue
      const value = parseEdit(param, raw)
      if (value !== undefined && value !== param.value) out[param.parameter] = value
    }
    return out
  }, [channel, edits])
  const changeCount = Object.keys(changes).length

  const save = async (): Promise<void> => {
    if (channel === undefined) return
    setBusy(true)
    try {
      const done = await write({
        action: 'setCcuChannelConfig',
        input: { integrationId, channel: channel.channel, values: changes },
        schema: OkResultSchema,
        title: t('config.confirmTitle'),
        message: t('config.confirmMessage', {
          channel: channel.channel,
          count: changeCount,
          names: Object.keys(changes).join(', '),
        }),
        confirmLabel: t('config.confirmLabel'),
      })
      if (done !== null) {
        setEdits({})
        config.reload()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <SheetFrame
      title={t('config.title', { name: device.name ?? device.address })}
      onClose={onClose}
      testID="ccu-config-sheet"
    >
      {config.error !== null ? (
        <ReadWarning
          title={t('config.loadFailed')}
          message={config.error}
          onRetry={config.reload}
        />
      ) : config.data === undefined ? (
        <BlockSkeleton />
      ) : channel === undefined ? (
        <Muted text={t('config.none')} />
      ) : (
        <>
          {channels.length > 1 ? (
            <SelectRow
              label={t('config.channel')}
              value={channel.channel}
              onChange={(next) => {
                setPicked(next)
                setEdits({})
              }}
              options={channels.map((c) => ({
                value: c.channel,
                label: c.channelType === null ? c.channel : `${c.channel} · ${c.channelType}`,
              }))}
              last
            />
          ) : null}
          {channel.error !== null ? (
            <ReadWarning
              title={t('config.loadFailed')}
              message={t('config.valuesUnreadable', { error: channel.error })}
            />
          ) : null}
          <Block title={channel.channel}>
            {channel.params.map((param, index) => (
              <CardRow key={param.parameter} first={index === 0}>
                <ParamEditor
                  param={param}
                  edit={edits[`${channel.channel}/${param.parameter}`]}
                  onEdit={(value) =>
                    setEdits((prev) => ({
                      ...prev,
                      [`${channel.channel}/${param.parameter}`]: value,
                    }))
                  }
                />
              </CardRow>
            ))}
          </Block>
          <ActionButton
            label={t('config.save')}
            disabled={changeCount === 0 || busy}
            onPress={() => void save()}
          />
        </>
      )}
    </SheetFrame>
  )
}
