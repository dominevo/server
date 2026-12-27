import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { operatorLabel } from '../recipe-parts'
import { ServiceIsLine } from '../ServiceIsLine'

describe('ServiceIsLine', () => {
  it('says which value is compared with what', () => {
    render(
      <ServiceIsLine
        leaf={{
          kind: 'service-is',
          ref: { service: 'calendar', item: 'waste', value: 'event.now' },
          operator: 'gt',
          value: 60,
          unit: '%',
        }}
      />,
    )
    const line = screen.getByText(/calendar · waste · event\.now/)
    expect(line.textContent).toContain(operatorLabel('gt'))
    expect(line.textContent).toContain('60 %')
  })
})
