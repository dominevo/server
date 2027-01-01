/**
 * The name of the chosen tile, changed where it is: no sheet, the field stands on the page in the
 * tile's place, beside the tile's icon and under its section, with the hub's own name under it. It has
 * no buttons of its own: the header's Done ends the naming and keeps what was typed in the draft, as
 * the name on this dashboard, and Discard drops it. "Change everywhere" brings the one button, which
 * renames the device itself: that is written to the hub at once, outside the draft, so only a person
 * who may is offered it, the button says it, and a rename that was refused or did not happen stays on
 * screen.
 */
import { DASHBOARD_BOUNDS } from '@dominevo/types/client'
import {
  ToggleRow,
  useCapClient,
  useKitIsAdmin,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { textSetting } from '../../dashboards/model/widget-name'
import { Button, TextField } from '../kit-parts'
import { iconOf, toneOfTile } from '../map/state'
import { IconCircle } from '../tiles/IconCircle'
import { useWords } from '../words'
import { type RenameOutcome, renameDevice } from './rename-device'
import type { TileSheetProps } from './tile-sheets'

const PROBLEM: Readonly<Record<Exclude<RenameOutcome, 'renamed'>, string>> = {
  refused: 'dashboardsApp.name.refused',
  'not-sent': 'dashboardsApp.name.notSent',
  failed: 'dashboardsApp.name.failed',
}

/** The settings of a widget with its own name, or without one. */
function named(config: Readonly<Record<string, unknown>>, title: string): Record<string, unknown> {
  const { title: _old, ...others } = config
  return title === '' ? others : { ...others, title }
}

/** The tile's icon beside the field, as high as the field. */
const ICON = 44

export function TileNameInPlace(props: TileSheetProps): ReactElement {
  const { widget, page, edit, onClose, latest, ending } = props
  const { colors, spacing, radius, typography } = useKitTheme()
  const text = useWords()
  const client = useCapClient()
  const notice = useNotice()
  const isAdmin = useKitIsAdmin()
  const [deviceId] = widget.devices
  const read = deviceId === undefined ? undefined : page.tileOf(deviceId)
  const tile = read?.status === 'ok' ? read.tile : null
  const deviceName = tile === null ? null : tile.name
  const section = page.sections.find(({ widgets }) => widgets.some(({ id }) => id === widget.id))
  const own = textSetting(widget, 'title') ?? ''
  const [title, setTitle] = useState(own === '' ? (deviceName ?? '') : own)
  const [everywhere, setEverywhere] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Exclude<RenameOutcome, 'renamed'> | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const trimmed = title.trim()
  // One device, read, and a person who may rename it: else there is nothing to change everywhere.
  const mayRename = isAdmin && widget.devices.length === 1 && deviceName !== null
  const renaming = mayRename && everywhere
  const keep = (next: string): void =>
    edit({ type: 'configure', widgetId: widget.id, config: named(widget.config, next) })
  const rename = async (): Promise<void> => {
    if (deviceId === undefined) return
    setBusy(true)
    setProblem(null)
    const outcome = await renameDevice(client, deviceId, trimmed)
    // The person may have left the field meanwhile: what happened on the hub is still told, and
    // nothing is written on what is no longer there.
    const here = alive.current
    if (outcome !== 'renamed') {
      if (here) {
        setBusy(false)
        setProblem(outcome)
      }
      return
    }
    page.reload()
    notice({ title: text('dashboardsApp.name.renamed', { name: trimmed }) })
    // The tile follows its device again: a name of its own would hide the new one. Asked of the
    // draft as it is now, so a person who left the field meanwhile gets it too, and what they
    // changed on the tile since is kept.
    const now = latest(widget.id)
    if (own !== '' && now !== undefined && textSetting(now, 'title') === own) {
      edit({ type: 'configure', widgetId: now.id, config: named(now.config, '') })
    }
    if (!here) return
    setBusy(false)
    onClose()
  }
  /** The header's Done: what was typed is the name on this dashboard, and nothing reaches a device. */
  const end = (): void => {
    // A rename on its way is not waited for: its answer is told wherever the person is by then.
    if (!busy) {
      // The device's own name is not a name of the tile: it would stay when the device is renamed.
      const next = trimmed === deviceName ? '' : trimmed
      if (next !== own) keep(next)
    }
    onClose()
  }
  useEffect(() => {
    ending.current = end
    return () => {
      ending.current = null
    }
  })
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.sm }
  const card = {
    padding: spacing.lg,
    gap: spacing.sm,
    borderRadius: radius.tile ?? radius.xl,
    backgroundColor: colors.surface,
  }
  return (
    <View testID="name-in-place" style={{ gap: spacing.lg }}>
      <View style={card}>
        {section === undefined || section.title === '' ? null : (
          <Text accessibilityRole="header" style={quiet}>
            {section.title}
          </Text>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
          {tile === null ? null : (
            <IconCircle
              icon={iconOf({ widget }, tile)}
              tone={toneOfTile({ widget }, tile)}
              side={ICON}
            />
          )}
          <View style={{ flex: 1, minWidth: 0, gap: spacing.sm }}>
            <TextField
              label={text('dashboardsApp.name.label')}
              value={title}
              maxLength={DASHBOARD_BOUNDS.titleLength}
              disabled={busy}
              onChangeText={setTitle}
            />
            {deviceName === null ? null : (
              <Text style={quiet}>{text('dashboardsApp.name.inSystem', { name: deviceName })}</Text>
            )}
          </View>
        </View>
      </View>
      {mayRename ? (
        <View style={{ ...card, padding: spacing.xs }}>
          <ToggleRow
            last
            label={text('dashboardsApp.name.everywhere')}
            description={text(`dashboardsApp.name.everywhere${everywhere ? 'On' : 'Off'}`)}
            value={everywhere}
            disabled={busy}
            onValueChange={setEverywhere}
          />
        </View>
      ) : null}
      {problem === null ? null : (
        <Text
          accessibilityRole="alert"
          testID="rename-problem"
          style={{ ...quiet, color: colors.danger }}
        >
          {text(PROBLEM[problem])}
        </Text>
      )}
      {renaming ? (
        <Button
          label={text('dashboardsApp.name.rename')}
          kind="primary"
          size="lg"
          disabled={busy || trimmed === '' || trimmed === deviceName}
          // save-discard: the rename of a device is a one-shot write, asked by a button that names it
          onPress={() => void rename()}
        />
      ) : null}
    </View>
  )
}
