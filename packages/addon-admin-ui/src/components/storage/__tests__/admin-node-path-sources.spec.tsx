import { useNodePathSourceFor } from '@dominevo/ui-library'
import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminNodePathSources } from '../AdminNodePathSources'

const auth = vi.hoisted(() => ({ isAdmin: false }))

vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { isAdmin: auth.isAdmin } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useSystem: () => ({ trpcClient: { filesystemBrowse: {} } }),
}))

function Probe({ onSource }: { readonly onSource: (hasSource: boolean) => void }) {
  const sourceFor = useNodePathSourceFor()
  onSource(sourceFor?.('hub') != null)
  return null
}

describe('AdminNodePathSources', () => {
  beforeEach(() => {
    auth.isAdmin = false
  })

  it('gives a non-admin no source, so the field falls back to text', () => {
    const seen = vi.fn()
    render(
      <AdminNodePathSources>
        <Probe onSource={seen} />
      </AdminNodePathSources>,
    )
    expect(seen).toHaveBeenLastCalledWith(false)
  })

  it('gives an admin a source for the node', () => {
    auth.isAdmin = true
    const seen = vi.fn()
    render(
      <AdminNodePathSources>
        <Probe onSource={seen} />
      </AdminNodePathSources>,
    )
    expect(seen).toHaveBeenLastCalledWith(true)
  })
})
