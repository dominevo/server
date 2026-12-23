/**
 * ActivityEntryMenu — what sends an entry OUT (copy, share, export the source, show the payload, formatted or
 * source) lives in one header menu, never in a row of buttons over the content (planning#1289). The view state
 * (source or formatted, payload shown) is one hook so the sheet's header and the body agree.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet } from 'react-native'
import { Icon, useKitTheme, useNotice, type KitSelectorOption } from '@dominevo/viewer-kit'
import type { ActivityItem } from './activity-model.js'
import {
  contentText,
  entryExportJson,
  entryMenuActions,
  type EntryMenuAction,
  exportFileName,
} from './activity-detail-model.js'
import type { ActivityEntryNames } from './ActivityDetailBody.js'
import { KitSelector, useClipboard, useShareFile } from './kit-extras.js'
import { shareText, type SendOutcome } from './share-content.js'
import { RADIUS } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export interface EntryView {
  readonly raw: boolean
  readonly payloadShown: boolean
  readonly toggleRaw: () => void
  readonly togglePayload: () => void
}

export function useEntryView(): EntryView {
  const [raw, setRaw] = useState(false)
  const [payloadShown, setPayloadShown] = useState(false)
  return {
    raw,
    payloadShown,
    toggleRaw: () => setRaw((v) => !v),
    togglePayload: () => setPayloadShown((v) => !v),
  }
}

export function ActivityEntryMenu({
  item,
  names,
  view,
}: {
  readonly item: ActivityItem
  readonly names: ActivityEntryNames
  readonly view: EntryView
}): React.JSX.Element | null {
  const t = useNcT()
  const { colors } = useKitTheme()
  const notice = useNotice()
  const clipboard = useClipboard()
  const fileShare = useShareFile()
  const [open, setOpen] = useState(false)
  if (KitSelector === undefined) return null
  const labelOf = (action: EntryMenuAction): string => {
    if (action === 'raw')
      return view.raw ? t('app.activity.body.formatted') : t('app.activity.body.source')
    if (action === 'payload')
      return view.payloadShown ? t('app.activity.payload.hide') : t('app.activity.payload.show')
    return t(`app.activity.send.${action}`)
  }
  const options: readonly KitSelectorOption[] = entryMenuActions(item).map((action) => ({
    value: action,
    label: labelOf(action),
  }))
  const tell = (outcome: SendOutcome): void => {
    notice({ title: t(`app.activity.send.${outcome}`) })
  }
  const copy = async (text: string): Promise<void> => {
    tell((await clipboard.copy(text)) ? 'copied' : await shareText(text, names.title))
  }
  const run = async (action: EntryMenuAction): Promise<void> => {
    if (action === 'raw') view.toggleRaw()
    else if (action === 'payload') view.togglePayload()
    else if (action === 'copyContent') await copy(contentText(names.title, item.body))
    else if (action === 'copyJson') await copy(entryExportJson(item, names))
    else if (action === 'shareContent')
      tell(await shareText(contentText(names.title, item.body), names.title))
    else {
      const o = await fileShare.share({
        name: exportFileName(item),
        mimeType: 'application/json',
        text: entryExportJson(item, names),
      })
      tell(o === 'downloaded' ? 'saved' : o)
    }
  }
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={t('app.activity.menu.open')}
        testID="nc-activity-menu"
        style={[styles.button, { backgroundColor: colors.surface }]}
      >
        <Icon name="more-horizontal" size={18} color={colors.foreground} />
      </Pressable>
      <KitSelector
        kind="single"
        trigger="none"
        open={open}
        onOpenChange={setOpen}
        label={t('app.activity.menu.title')}
        options={options}
        value={null}
        searchable={false}
        onChange={(value) => {
          setOpen(false)
          const action = MENU_ACTIONS.find((a) => a === value)
          if (action !== undefined) void run(action)
        }}
      />
    </>
  )
}

const MENU_ACTIONS: readonly EntryMenuAction[] = [
  'raw',
  'copyContent',
  'shareContent',
  'exportJson',
  'copyJson',
  'payload',
]

const styles = StyleSheet.create({
  button: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
