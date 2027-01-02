/**
 * What needs a hand (planning#1667): low batteries, consumables, devices offline, one family or all
 * of them, read for the person from their own devices. A row opens its device, the title the whole
 * list; an administrator marks a consumable as replaced from there, always asked first.
 */
import { useCapClient, useConfirm } from '@dominevo/viewer-kit'
import { type ReactElement, useCallback, useMemo, useState } from 'react'
import { demoAttention, useDemo } from '../../dashboards/data/demo'
import { useAttention } from '../../dashboards/data/use-attention'
import {
  type AttentionRow,
  attentionFace,
  attentionSections,
  attentionShowOf,
  batteryPercentOf,
} from '../../dashboards/model/attention'
import { textSetting } from '../../dashboards/model/widget-name'
import { useDateLocale, useKitOpenDevice } from '../kit-parts'
import { AttentionTile, type AttentionWords } from '../tiles/AttentionTile'
import { sayWith, useWords } from '../words'
import { AttentionSheet } from './AttentionSheet'
import type { PageCellProps } from './PageCell'
import { useSeenMinute } from './use-seen-minute'

/** A yes the hub has to give within this. */
const REPLACE_DEADLINE_MS = 20_000

export function AttentionCell(props: PageCellProps): ReactElement {
  const { widget, w, h } = props
  // The viewer's page of the device: a row may be of one this page reads no tile of.
  const openDevice = useKitOpenDevice()
  const onOpen = useCallback((deviceId: number) => void openDevice(deviceId), [openDevice])
  const text = useWords()
  const say = useMemo(() => sayWith(text), [text])
  const locale = useDateLocale()
  const now = useSeenMinute()
  const confirm = useConfirm()
  const client = useCapClient()
  const show = attentionShowOf(widget.config['show'])
  const demo = useDemo()
  const {
    read: told,
    sent,
    unconfirmed,
    markSent,
    unmarkSent,
    retry,
  } = useAttention(show, batteryPercentOf(widget.config['batteryPercent']), !demo)
  const [listed, setListed] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const sections = useMemo(() => {
    const clock = (at: number): string =>
      new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    const read = demo ? { status: 'ok' as const, answer: demoAttention(say, now) } : told
    return attentionSections(read, show, { say, now, clock, sent, unconfirmed })
  }, [demo, told, show, say, now, locale, sent, unconfirmed])
  const face = attentionFace(sections, show, { w, h }, say)
  const words = useMemo<AttentionWords>(
    () => ({
      list: text('dashboardsApp.attention.openList'),
      replace: (item) => text('dashboardsApp.attention.replace.label', { item }),
    }),
    [text],
  )
  const replace = useCallback(
    async (row: AttentionRow) => {
      if (row.item === null) return
      const { key, name: item } = row.item
      setProblem(null)
      const yes = await confirm({
        title: text('dashboardsApp.attention.replace.title', { item }),
        message: text('dashboardsApp.attention.replace.message', { item, device: row.name }),
        confirmLabel: text('dashboardsApp.attention.replace.confirm'),
      })
      if (!yes) return
      // Before the answer: a second press while the hub is slow finds nothing to press.
      markSent(row.key)
      try {
        await client.mutate(
          'consumables',
          'reset',
          { deviceId: row.deviceId, key },
          { deadlineMs: REPLACE_DEADLINE_MS },
        )
      } catch {
        unmarkSent(row.key)
        // Nobody knows it was done: the row is as it was again, and the person is told in words.
        setProblem(text('dashboardsApp.attention.replace.failed', { item, device: row.name }))
        setListed(true)
      }
    },
    [client, confirm, text, markSent, unmarkSent],
  )
  const openList = useCallback(() => {
    // A read that failed is first read again; the list says the same "not read" meanwhile.
    retry?.()
    setListed(true)
  }, [retry])
  const close = useCallback(() => {
    setListed(false)
    setProblem(null)
  }, [])
  const title = textSetting(widget, 'title') ?? say(`dashboards.attention.${show}`)
  return (
    <>
      <AttentionTile
        face={face}
        size={{ w, h }}
        words={words}
        onList={openList}
        onDevice={onOpen}
        onReplace={(row) => void replace(row)}
      />
      {listed ? (
        <AttentionSheet
          title={title}
          sections={sections}
          words={words}
          problem={problem}
          onDevice={(deviceId) => {
            close()
            onOpen(deviceId)
          }}
          onReplace={(row) => void replace(row)}
          onClose={close}
        />
      ) : null}
    </>
  )
}
