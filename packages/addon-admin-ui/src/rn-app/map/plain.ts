/** The plain tile, and what stands for a device or a widget there is nothing to draw of. */
import type { DeviceTile } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { textSetting, widgetNameOf } from '../../dashboards/model/widget-name'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { iconOf, lineOf, nameOf, stateOf, tileState, toneOfTile } from './state'

interface Words {
  readonly name: string
  readonly line: string
  readonly icon: string
}

export function quietTile(
  context: MapContext,
  words: Words,
  status: 'ok' | 'unknown' = 'ok',
): Drawn {
  return {
    kind: 'base',
    data: {
      ...stateOf(context, status),
      ...words,
      size: drawingSize(context.size, 1),
      tone: 'neutral',
    },
  }
}

export function baseTile(context: MapContext, tile: DeviceTile, line?: string): Drawn {
  const scene = tile.kind === 'action' && tile.role === 'scene' && tile.state !== 'unknown'
  return {
    kind: 'base',
    data: {
      ...tileState(context, tile),
      size: drawingSize(context.size, 1),
      name: nameOf(context, tile),
      line: line ?? (scene ? context.text('dashboardsApp.tile.scene') : lineOf(context, tile)),
      icon: iconOf(context, tile),
      tone: toneOfTile(context, tile),
      // A door left open, a lock not locked: the whole tile says it.
      solid: tile.tone === 'warning' && tile.state !== 'offline' && tile.state !== 'unknown',
    },
  }
}

const MISSING_WORDS = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
  gone: 'dashboardsApp.tile.gone',
} as const

/** A widget whose device has no tile: being read, not read, or not there for this person. */
export function missingTile(context: MapContext, status: Exclude<TileRead['status'], 'ok'>): Drawn {
  const name = textSetting(context.widget, 'title') ?? context.text('dashboardsApp.device')
  const line = context.text(MISSING_WORDS[status])
  return quietTile(context, { name, line, icon: 'circle-question-mark' }, 'unknown')
}

/** A widget this app does not draw: it says its name, and where it opens. */
export function webTile(context: MapContext): Drawn {
  const { widget, text } = context
  const name = widgetNameOf(widget, {
    addonName: () => undefined,
    autoName: () => undefined,
    kindName: (widgetId) => {
      const key = `dashboardsApp.widget.${widgetId}`
      const word = text(key)
      return word === key ? text('dashboardsApp.tile.widget') : word
    },
    deviceName: () => undefined,
    unknown: text('dashboardsApp.tile.widget'),
    device: text('dashboardsApp.tile.widget'),
  })
  return quietTile(context, { name, line: text('dashboardsApp.tile.onWeb'), icon: 'external-link' })
}
