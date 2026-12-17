// @vitest-environment jsdom
/// <reference types="@testing-library/jest-dom" />
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ImageCropDialog } from '../image-crop-dialog'

expect.extend(jestDomMatchers)

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

function loadPicture(width: number, height: number): void {
  const picture = document.querySelector('dialog img')
  if (!(picture instanceof HTMLImageElement)) throw new Error('no picture in the dialog')
  Object.defineProperty(picture, 'naturalWidth', { value: width })
  Object.defineProperty(picture, 'naturalHeight', { value: height })
  fireEvent.load(picture)
}

describe('ImageCropDialog', () => {
  it('starts with the biggest centred square and writes it on Use', async () => {
    const onApply = vi.fn(async () => null)
    const onClose = vi.fn()
    render(<ImageCropDialog src="/pic.png" aspect={1} onApply={onApply} onClose={onClose} />)
    loadPicture(1200, 800)
    fireEvent.click(screen.getByRole('button', { name: 'Use this crop' }))
    await waitFor(() => expect(onApply).toHaveBeenCalledWith({ x: 0.1666, y: 0, size: 1 }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('arrow keys slide the square, clamped to the picture', async () => {
    const onApply = vi.fn(async () => null)
    render(
      <ImageCropDialog
        src="/pic.png"
        aspect={1}
        initialCrop={{ x: 0, y: 0, size: 0.5 }}
        onApply={onApply}
        onClose={() => undefined}
      />,
    )
    loadPicture(1200, 800)
    const square = screen.getByRole('slider', { name: 'Kept square' })
    fireEvent.keyDown(square, { key: 'ArrowRight' })
    fireEvent.keyDown(square, { key: 'ArrowLeft' })
    fireEvent.keyDown(square, { key: 'ArrowLeft' })
    fireEvent.click(screen.getByRole('button', { name: 'Use this crop' }))
    await waitFor(() => expect(onApply).toHaveBeenCalledWith({ x: 0, y: 0, size: 0.5 }))
  })

  it('a refused crop stays open and says why', async () => {
    const onClose = vi.fn()
    render(
      <ImageCropDialog
        src="/pic.png"
        aspect={1}
        onApply={async () => 'That crop does not fit the image.'}
        onClose={onClose}
      />,
    )
    loadPicture(800, 800)
    fireEvent.click(screen.getByRole('button', { name: 'Use this crop' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('does not fit')
    expect(onClose).not.toHaveBeenCalled()
  })
})
