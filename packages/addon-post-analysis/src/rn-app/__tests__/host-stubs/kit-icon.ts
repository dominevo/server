/** The kit's icon as a named DOM element, for the specs that mount a component in jsdom. */
import React from 'react'

export const Icon = (p: { readonly name: string }): React.JSX.Element =>
  React.createElement('i', { 'data-icon': p.name })
