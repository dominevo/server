/**
 * icons — the kit's `Icon` (a catalog name) as the icon component the kit's `ToggleRow` takes. The host draws the
 * glyph: the app never imports an icon set.
 */

import type { KitIconComponent } from '@dominevo/viewer-kit'
import { Icon } from '@dominevo/viewer-kit'
import React from 'react'

function glyph(name: string): KitIconComponent {
  return function Glyph({ size, color }): React.JSX.Element {
    return <Icon name={name} size={typeof size === 'number' ? size : undefined} color={color} />
  }
}

export const BellOffIcon = glyph('bell-off')
