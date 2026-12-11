/**
 * The library's files, one tab per source the cap names. A source that could not
 * be reached is UNKNOWN, never an empty list (D315); a rate limit says when it lifts.
 */
import type { IrLibrarySource } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../i18n'

const RETRY_AT = Date.UTC(2026, 0, 2, 3, 4, 5)

const OK: IrLibrarySource = {
  id: 'flipper-irdb',
  label: 'Flipper-IRDB',
  format: 'flipper',
  addonId: 'core-blocks',
  status: 'ok',
  categories: ['TVs'],
}
const LIMITED: IrLibrarySource = {
  id: 'community',
  label: 'Community',
  format: 'smartir',
  addonId: 'core-blocks',
  status: 'failed',
  categories: [],
  error: { reason: 'rate-limited', message: 'slow down', retryAt: RETRY_AT },
}
const DOWN: IrLibrarySource = {
  ...LIMITED,
  error: { reason: 'unreachable', message: 'no route' },
}

let sources: readonly IrLibrarySource[] = [OK, LIMITED]
let search: unknown = { status: 'ok', truncated: false, files: [] }
const searchCalls: unknown[] = []

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useIrLibraryDescribe: () => ({ data: sources, status: 'success', refetch: vi.fn() }),
  useIrLibrarySearch: (input: unknown) => {
    searchCalls.push(input)
    return { data: search, status: 'success', refetch: vi.fn() }
  },
  useIrLibraryCoverage: () => ({ data: undefined, status: 'pending' }),
}))

import { IrLibraryFiles } from '../IrLibraryFiles'

function mount(remembered: { sourceId: string; fileId: string } | null = null) {
  return render(
    <IrLibraryFiles roleNames={['power', 'mute']} remembered={remembered} onOpen={vi.fn()} />,
  )
}

beforeEach(() => {
  sources = [OK, LIMITED]
  search = { status: 'ok', truncated: false, files: [] }
  searchCalls.length = 0
})

describe('IrLibraryFiles', () => {
  it('names a failed source as unknown, and never searches it or lists it as empty', () => {
    mount({ sourceId: 'community', fileId: 'x.json' })
    expect(screen.getByTestId('library-source-unknown').textContent).toMatch(/files are unknown/)
    expect(screen.queryByText(/No files|Nothing matches/i)).toBeNull()
    expect(searchCalls).toEqual([])
  })

  it('says when a rate limit lifts', () => {
    mount({ sourceId: 'community', fileId: 'x.json' })
    expect(screen.getByTestId('library-source-unknown').textContent).toMatch(/try again after/i)
    expect(screen.getByTestId('library-source-unknown').textContent).toMatch(/\d/)
  })

  it('names the reason of a source that is simply unreachable', () => {
    sources = [DOWN]
    mount()
    expect(screen.getByTestId('library-source-unknown').textContent).toMatch(/reach/i)
  })

  it('marks the failed source on its tab', () => {
    mount()
    expect(screen.getByTestId('library-source-community').textContent).toMatch(/unknown/i)
  })

  it('lists the files of a source that answered, and opens one on click', () => {
    const onOpen = vi.fn()
    search = {
      status: 'ok',
      truncated: false,
      files: [{ fileId: 'a.ir', name: 'a.ir', path: 'a.ir', protocol: 'NEC', commandCount: 3 }],
    }
    render(<IrLibraryFiles roleNames={['power']} remembered={null} onOpen={onOpen} />)
    fireEvent.click(screen.getByText('a.ir'))
    expect(onOpen).toHaveBeenCalledWith({
      source: OK,
      file: expect.objectContaining({ fileId: 'a.ir' }),
    })
  })

  it('shows a search that failed as an error, not as no files', () => {
    search = { status: 'failed', error: { reason: 'unreachable', message: 'no route' } }
    mount()
    expect(screen.queryByText(/No files|Nothing matches/i)).toBeNull()
    expect(screen.getByRole('alert')).toBeTruthy()
  })
})
