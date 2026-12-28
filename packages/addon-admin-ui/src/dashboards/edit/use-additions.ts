/** Adding to the page: what is being asked for, where it goes, and the edits it ends in. */
import type { TileLocation, TileSections } from '@dominevo/types'
import type {
  DashboardBreakpoint,
  DashboardPage,
  DashboardSection,
  DashboardWidget,
} from '@dominevo/types/client'
import { useOptionalWidgetRegistry } from '@dominevo/ui-library'
import { useCallback, useState } from 'react'
import type { DropPlace } from '../model/draft'
import type { GridRect, GridSize } from '../model/layout'
import { newId } from '../model/new-id'
import { sectionFromRoom } from '../model/room-section'
import { startStyleOf } from '../model/style-sizes'
import { CORE_WIDGETS } from '../widgets/registry'
import {
  needsDevice,
  needsRoom,
  needsStyle,
  offerOf,
  sizeOf,
  startConfigOf,
  type WidgetOffer,
  widgetIdOf,
} from './offers'
import type { Editor } from './use-editor'

/** `sectionId` is null when the person did not say which section. */
interface AddPlace {
  readonly sectionId: string | null
  readonly at?: DropPlace
}

/** The question on the screen. */
export type AddStep =
  | { readonly kind: 'catalogue'; readonly sectionId: string | null }
  | { readonly kind: 'device'; readonly offer: WidgetOffer; readonly place: AddPlace }
  | { readonly kind: 'content'; readonly widget: DashboardWidget; readonly place: AddPlace }
  /** How the device just picked is drawn. */
  | { readonly kind: 'style'; readonly widget: DashboardWidget; readonly place: AddPlace }
  /** Which room a widget is of. */
  | { readonly kind: 'widget-room'; readonly offer: WidgetOffer; readonly place: AddPlace }
  /** Which room a section is made from. */
  | { readonly kind: 'room' }
  | { readonly kind: 'section' }

export type SectionLabel = Pick<DashboardSection, 'title' | 'icon'>

export interface Additions {
  readonly step: AddStep | null
  readonly cancel: () => void
  /** The section a widget goes in when it is not dropped anywhere. */
  readonly target: DashboardSection | undefined
  readonly openCatalogue: (sectionId: string | null) => void
  readonly pickOffer: (offer: WidgetOffer) => void
  readonly drop: (offerId: string, sectionId: string | null, rect: GridRect) => void
  /** Its type, when it is known: the size may depend on it. */
  readonly pickDevice: (deviceId: number, type?: string) => void
  /** The widget of the `content` or the `style` step as it was set. */
  readonly addFilled: (widget: DashboardWidget, size: GridSize) => void
  readonly pickWidgetRoom: (room: TileLocation) => void
  readonly askRoom: () => void
  readonly pickRoom: (room: TileLocation, sections: TileSections) => void
  readonly askSection: () => void
  readonly addSection: (label: SectionLabel) => void
}

/** The section asked for, else the last: the one asked for may be gone since. */
const targetOf = (page: DashboardPage, sectionId: string | null): DashboardSection | undefined =>
  page.sections.find(({ id }) => id === sectionId) ?? page.sections.at(-1)

const widgetOf = (
  offer: WidgetOffer,
  devices: readonly number[],
  config: DashboardWidget['config'] = {},
): DashboardWidget => {
  const widget: DashboardWidget = {
    id: newId(),
    source: offer.source,
    widgetId: widgetIdOf(offer),
    devices: [...devices],
    config,
  }
  // A device is asked for its style.
  const style = needsStyle(offer) ? null : startStyleOf(widget)
  return style === null ? widget : { ...widget, look: { style } }
}

/** `sectionInView` is asked when a person adds without saying where, and no widget is selected. */
export function useAdditions(
  editor: Editor,
  breakpoint: DashboardBreakpoint,
  sectionInView: () => string | null,
): Additions {
  const { page, edit, select, selectedId } = editor
  const registry = useOptionalWidgetRegistry()
  const [step, setStep] = useState<AddStep | null>(null)
  const cancel = useCallback(() => setStep(null), [])
  const target = targetOf(
    page,
    step?.kind === 'catalogue'
      ? step.sectionId
      : step?.kind === 'content' || step?.kind === 'style'
        ? step.place.sectionId
        : null,
  )
  // Fixed when the question opens: the page under it may scroll.
  const here = useCallback(
    (): string | null =>
      page.sections.find(({ widgets }) => widgets.some(({ id }) => id === selectedId))?.id ??
      sectionInView(),
    [page, selectedId, sectionInView],
  )

  const addWidget = useCallback(
    (widget: DashboardWidget, place: AddPlace, size: GridSize): void => {
      let sectionId = targetOf(page, place.sectionId)?.id
      if (sectionId === undefined) {
        sectionId = newId()
        edit({
          type: 'add-section',
          pageId: page.id,
          section: { id: sectionId, title: '', widgets: [] },
        })
      }
      edit({
        type: 'add-widget',
        sectionId,
        widget,
        size,
        ...(place.at && { at: place.at }),
      })
      select(widget.id)
      setStep(null)
    },
    [page, edit, select],
  )
  const add = useCallback(
    (offer: WidgetOffer, place: AddPlace, devices: readonly number[], type?: string): void =>
      addWidget(widgetOf(offer, devices), place, sizeOf(offer, type)),
    [addWidget],
  )
  /** Asks which device it is for, or what it shows, unless it needs neither. */
  const addOrAsk = useCallback(
    (offer: WidgetOffer, place: AddPlace): void => {
      const config = startConfigOf(offer)
      if (config) setStep({ kind: 'content', widget: widgetOf(offer, [], config), place })
      else if (needsDevice(offer)) setStep({ kind: 'device', offer, place })
      else if (needsRoom(offer)) setStep({ kind: 'widget-room', offer, place })
      else add(offer, place, [])
    },
    [add],
  )

  const pickOffer = (offer: WidgetOffer): void =>
    addOrAsk(offer, { sectionId: step?.kind === 'catalogue' ? step.sectionId : here() })
  const drop = useCallback(
    (offerId: string, sectionId: string | null, { x, y }: GridRect): void => {
      const offer = offerOf(offerId, registry)
      if (offer) addOrAsk(offer, { sectionId, at: { breakpoint, to: { x, y } } })
    },
    [breakpoint, registry, addOrAsk],
  )
  const pickDevice = (deviceId: number, type?: string): void => {
    if (step?.kind === 'style') {
      return setStep({ ...step, widget: { ...step.widget, devices: [deviceId] } })
    }
    if (step?.kind !== 'device') return
    const { offer, place } = step
    if (needsStyle(offer)) setStep({ kind: 'style', widget: widgetOf(offer, [deviceId]), place })
    else add(offer, place, [deviceId], type)
  }

  const pickWidgetRoom = ({ id }: TileLocation): void => {
    if (step?.kind !== 'widget-room') return
    const { offer, place } = step
    addWidget(widgetOf(offer, [], { roomId: id }), place, sizeOf(offer))
  }

  const addFilled = (widget: DashboardWidget, size: GridSize): void => {
    if (step?.kind === 'content' || step?.kind === 'style') addWidget(widget, step.place, size)
  }

  const pickRoom = (room: TileLocation, sections: TileSections): void => {
    const section = sectionFromRoom(room, sections)
    const sizes = new Map(
      section.widgets.map(({ id, widgetId }) => [
        id,
        CORE_WIDGETS[widgetId === 'camera' ? 'camera' : 'device-tile'].defaultSize,
      ]),
    )
    edit({ type: 'add-section', pageId: page.id, section, sizes })
    setStep(null)
  }

  const askSection = useCallback(() => setStep({ kind: 'section' }), [])
  const openCatalogue = useCallback(
    (sectionId: string | null) => setStep({ kind: 'catalogue', sectionId: sectionId ?? here() }),
    [here],
  )
  const askRoom = useCallback(() => setStep({ kind: 'room' }), [])
  const addSection = (label: SectionLabel): void => {
    edit({ type: 'add-section', pageId: page.id, section: { id: newId(), widgets: [], ...label } })
    setStep(null)
  }

  return {
    step,
    cancel,
    target,
    openCatalogue,
    pickOffer,
    drop,
    pickDevice,
    addFilled,
    pickWidgetRoom,
    askRoom,
    pickRoom,
    askSection,
    addSection,
  }
}
