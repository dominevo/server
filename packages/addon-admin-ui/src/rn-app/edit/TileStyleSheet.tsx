/**
 * The style of the chosen tile: the ones the web offers for what its device is, all drawn side by side
 * with the person's own device, and named under them. The size is not chosen here, only by stretching
 * the tile on the page; a style that does not have the size the tile has brings the nearest one it has.
 */
import { FilterChips, useKitIsAdmin, useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, useWindowDimensions } from 'react-native'
import { useStyleDraft } from '../../dashboards/edit/use-style-draft'
import { refitSize } from '../../dashboards/model/size-scale'
import type { StyleChoice } from '../../dashboards/model/style-about'
import { becoming, widgetInStyle } from '../../dashboards/model/style-subject'
import { SegmentedControl } from '../kit-parts'
import { PERSON } from '../native-host'
import { useWords } from '../words'
import { EditSheet } from './EditSheet'
import { scaleOfTile, sizeIn } from './sizes'
import { StyleGallery, type StyleLook } from './StyleGallery'
import type { TileSheetProps } from './tile-sheets'

/** More than these do not fit side by side on a narrow phone. */
const SEGMENTS = 4
const ONE_CELL = { w: 2, h: 1 }
/** What the sheet draws beside the gallery, and leaves of the page over it: title, names, Done. */
const BESIDE_GALLERY = 380
/** Less than two rows shows nothing of a tile. */
const LEAST_ROOM = 180

export function TileStyleSheet({ widget, page, edit, onClose }: TileSheetProps): ReactElement {
  const { colors, typography } = useKitTheme()
  const text = useWords()
  const isAdmin = useKitIsAdmin()
  const window = useWindowDimensions()
  const [deviceId] = widget.devices
  const read = deviceId === undefined ? undefined : page.tileOf(deviceId)
  const tile = read?.status === 'ok' ? read.tile : null
  const current = sizeIn(page.layout, widget.id) ?? ONE_CELL
  const drafted = useStyleDraft({
    callerId: PERSON,
    isAdmin,
    widget,
    deviceId,
    tile,
    size: current,
    columns: page.columns,
    scaleOf: scaleOfTile,
  })
  const { choices, value, style } = drafted
  const options = (choices ?? []).map((id) => ({
    value: id,
    id,
    label: text(`dashboardsApp.style.name.${id}`),
  }))
  const looks = options.map(({ value: choice, label }): StyleLook => {
    if (choice === 'now') return { choice, label, widget, size: current }
    const shown = widgetInStyle(widget, tile, choice)
    const sizes = scaleOfTile(shown, tile, choice)?.sizes
    return {
      choice,
      label,
      widget: shown,
      size: sizes ? refitSize(sizes, current, page.columns) : current,
    }
  })
  const done = (): void => {
    if (style !== null) {
      edit({
        type: 'configure',
        widgetId: widget.id,
        config: becoming(widget, drafted.widgetId).config,
        options: { look: { ...widget.look, style }, tap: widget.tap, visible: widget.visible },
        ...(drafted.widgetId !== widget.widgetId && { becomes: drafted.widgetId }),
        ...(drafted.sizes && { sizes: drafted.sizes }),
      })
    }
    onClose()
  }
  const quiet = { color: colors.foregroundMuted, fontSize: typography.size.md }
  return (
    <EditSheet
      title={text('dashboardsApp.edit.styleTitle')}
      testID="style-sheet"
      onClose={onClose}
      done={{ label: text('dashboardsApp.edit.done'), disabled: drafted.waiting, onPress: done }}
    >
      {choices === null ? (
        <Text style={quiet}>{text('dashboardsApp.style.reading')}</Text>
      ) : (
        <StyleGallery
          page={page}
          looks={looks}
          value={value}
          onChoose={drafted.choose}
          room={Math.max(LEAST_ROOM, window.height - BESIDE_GALLERY)}
        />
      )}
      {choices === null ? null : options.length < 2 ? (
        <Text style={quiet}>{text('dashboardsApp.style.onlyOne')}</Text>
      ) : options.length <= SEGMENTS ? (
        <SegmentedControl<StyleChoice> options={options} value={value} onChange={drafted.choose} />
      ) : (
        <FilterChips
          mode="single"
          options={options}
          selected={[value]}
          onChange={([next]) => {
            const chosen = choices.find((one) => one === next)
            if (chosen !== undefined) drafted.choose(chosen)
          }}
        />
      )}
    </EditSheet>
  )
}
