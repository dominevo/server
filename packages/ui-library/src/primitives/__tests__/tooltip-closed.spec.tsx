// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Tooltip, TooltipContent, TooltipTrigger } from '../tooltip'

describe('Tooltip content', () => {
  it('takes no layout box while closed, so a scrolling ancestor gains no overflow from it', () => {
    render(
      <Tooltip>
        <TooltipTrigger>trigger</TooltipTrigger>
        <TooltipContent>tip</TooltipContent>
      </Tooltip>,
    )
    const tip = screen.getByRole('tooltip', { hidden: true })
    expect(tip.className).toContain('hidden')
    expect(tip.className).not.toContain('opacity-100')
  })

  it('shows when held open', () => {
    render(
      <Tooltip open>
        <TooltipTrigger>trigger</TooltipTrigger>
        <TooltipContent>tip</TooltipContent>
      </Tooltip>,
    )
    const tip = screen.getByRole('tooltip')
    expect(tip.className).toContain('opacity-100')
    expect(tip.className).not.toContain('hidden')
  })

  it('resets the case, weight and tracking an uppercase section label would hand down (planning#1106)', () => {
    render(
      <Tooltip open>
        <TooltipTrigger>trigger</TooltipTrigger>
        <TooltipContent>tip</TooltipContent>
      </Tooltip>,
    )
    const classes = screen.getByRole('tooltip').className.split(' ')
    expect(classes).toEqual(
      expect.arrayContaining(['normal-case', 'font-normal', 'tracking-normal']),
    )
  })
})
