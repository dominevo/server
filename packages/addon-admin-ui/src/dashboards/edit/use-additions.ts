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
import { CORE_WIDGETS } from '../widgets/registry'
import { needsDevice, offerOf, sizeOf, type WidgetOffer } from './offers'
import type { Editor } from './use-editor'

/** `sectionId` is null when the person did not say which section. */
interface AddPlace {
  readonly sectionId: string | null
  readonly at?: DropPlace
  readonly size?: GridSize
}

/** The question on the screen. */
export type AddStep =
  | { readonly kind: 'catalogue'; readonly sectionId: string | null }
  | { readonly kind: 'device'; readonly offer: WidgetOffer; readonly place: AddPlace }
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
  readonly askRoom: () => void
  readonly pickRoom: (room: TileLocation, sections: TileSections) => void
  readonly askSection: () => void
  readonly addSection: (label: SectionLabel) => void
}

/** The section asked for, else the last: the one asked for may be gone since. */
const targetOf = (page: DashboardPage, sectionId: string | null): DashboardSection | undefined =>
  page.sections.find(({ id }) => id === sectionId) ?? page.sections.at(-1)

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
  const target = targetOf(page, step?.kind === 'catalogue' ? step.sectionId : null)
  // Fixed when the question opens: the page under it may scroll.
  const here = useCallback(
    (): string | null =>
      page.sections.find(({ widgets }) => widgets.some(({ id }) => id === selectedId))?.id ??
      sectionInView(),
    [page, selectedId, sectionInView],
  )

  const add = useCallback(
    (offer: WidgetOffer, place: AddPlace, devices: readonly number[], type?: string): void => {
      const widget: DashboardWidget = {
        id: newId(),
        source: offer.source,
        widgetId: offer.id,
        devices: [...devices],
        config: {},
      }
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
        size: place.size ?? sizeOf(offer, type),
        ...(place.at && { at: place.at }),
      })
      select(widget.id)
      setStep(null)
    },
    [page, edit, select],
  )
  /** Asks which device it is for, unless it is for none. */
  const addOrAsk = useCallback(
    (offer: WidgetOffer, place: AddPlace): void => {
      if (needsDevice(offer)) setStep({ kind: 'device', offer, place })
      else add(offer, place, [])
    },
    [add],
  )

  const pickOffer = (offer: WidgetOffer): void =>
    addOrAsk(offer, { sectionId: step?.kind === 'catalogue' ? step.sectionId : here() })
  const drop = useCallback(
    (offerId: string, sectionId: string | null, { x, y, w, h }: GridRect): void => {
      const offer = offerOf(offerId, registry)
      if (offer) addOrAsk(offer, { sectionId, at: { breakpoint, to: { x, y } }, size: { w, h } })
    },
    [breakpoint, registry, addOrAsk],
  )
  const pickDevice = (deviceId: number, type?: string): void => {
    if (step?.kind === 'device') add(step.offer, step.place, [deviceId], type)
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
    askRoom,
    pickRoom,
    askSection,
    addSection,
  }
}
