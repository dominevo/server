import { describe, expect, it, vi } from 'vitest'
import { createBrightnessControl, createSharedHold } from '../media-brightness.js'

function screen(level: number | null = 0.5) {
  const answers: Array<(value: number | null) => void> = []
  const port = {
    read: vi.fn(() => new Promise<number | null>((done) => answers.push(done))),
    write: vi.fn(),
    restore: vi.fn(),
  }
  const answer = async (value: number | null = level): Promise<void> => {
    answers.shift()?.(value)
    await Promise.resolve()
  }
  return { port, answer }
}

describe('a brightness drag', () => {
  it('starts from the level read, and right is brighter within 0..1', async () => {
    const { port, answer } = screen()
    const onLevel = vi.fn()
    const drag = createBrightnessControl(port).begin(onLevel)
    await answer()
    drag.move(0.25)
    expect(port.write).toHaveBeenLastCalledWith(0.75)
    drag.move(2)
    expect(onLevel).toHaveBeenLastCalledWith(1)
    drag.move(-2)
    expect(onLevel).toHaveBeenLastCalledWith(0)
  })

  it('moves made before the read answers are applied when it does', async () => {
    const { port, answer } = screen()
    const drag = createBrightnessControl(port).begin(() => undefined)
    drag.move(0.1)
    drag.move(0.2)
    expect(port.write).not.toHaveBeenCalled()
    await answer()
    expect(port.write).toHaveBeenCalledTimes(1)
    expect(port.write).toHaveBeenCalledWith(0.7)
  })

  it('a read that answers after the player left writes nothing and restores nothing', async () => {
    const { port, answer } = screen()
    const control = createBrightnessControl(port)
    control.begin(() => undefined).move(0.2)
    control.release()
    await answer()
    expect(port.write).not.toHaveBeenCalled()
    expect(port.restore).not.toHaveBeenCalled()
  })

  it('a second drag ignores the first one’s late read', async () => {
    const { port, answer } = screen()
    const control = createBrightnessControl(port)
    control.begin(() => undefined).move(0.4)
    control.begin(() => undefined).move(0.1)
    await answer(0)
    await answer(0.5)
    expect(port.write.mock.calls).toEqual([[0.6]])
  })

  it('a level that cannot be read changes nothing', async () => {
    const { port, answer } = screen()
    createBrightnessControl(port)
      .begin(() => undefined)
      .move(0.1)
    await answer(null)
    expect(port.write).not.toHaveBeenCalled()
  })

  it('writes the person’s level again, and puts the screen back once', async () => {
    const { port, answer } = screen()
    const control = createBrightnessControl(port)
    control.reapply()
    expect(port.write).not.toHaveBeenCalled()
    const drag = control.begin(() => undefined)
    await answer()
    drag.move(-0.2)
    port.write.mockClear()
    control.reapply()
    expect(port.write).toHaveBeenCalledWith(0.3)
    control.release()
    control.release()
    expect(port.restore).toHaveBeenCalledTimes(1)
    port.write.mockClear()
    control.reapply()
    expect(port.write).not.toHaveBeenCalled()
  })
})

describe('the players sharing one screen', () => {
  const queue = () => {
    const runs: Array<() => void> = []
    return {
      later: (run: () => void) => void runs.push(run),
      flush: () => runs.splice(0).forEach((run) => run()),
    }
  }

  it('the next episode taking over keeps the screen; the last one leaving frees it', () => {
    const { later, flush } = queue()
    const onFree = vi.fn()
    const hold = createSharedHold(onFree, later)
    const first = hold.take()
    first()
    const second = hold.take()
    flush()
    expect(onFree).not.toHaveBeenCalled()
    second()
    second()
    flush()
    expect(onFree).toHaveBeenCalledTimes(1)
  })
})
