import { describe, expect, it } from 'vitest'
import { toDesktopUpdateStatus, toInstallResult, type UpdateStatusInput } from '../update-status'

const base: UpdateStatusInput = {
  available: false,
  downloaded: false,
  checking: false,
  version: null,
  error: null,
  percent: 0,
  staged: null,
}

describe('toDesktopUpdateStatus', () => {
  it('idle, checking, downloading with a clamped percent', () => {
    expect(toDesktopUpdateStatus(base)).toEqual({ state: 'idle' })
    expect(toDesktopUpdateStatus({ ...base, checking: true })).toEqual({ state: 'checking' })
    expect(toDesktopUpdateStatus({ ...base, available: true, percent: 41.6 })).toEqual({
      state: 'downloading',
      percent: 42,
    })
    expect(toDesktopUpdateStatus({ ...base, available: true, percent: 140 })).toEqual({
      state: 'downloading',
      percent: 100,
    })
  })

  it('downloaded but not staged by the native updater is NOT ready (a quit would install nothing)', () => {
    const downloaded = { ...base, available: true, downloaded: true, version: '2.0.0' }
    expect(toDesktopUpdateStatus({ ...downloaded, staged: false })).toEqual({
      state: 'downloading',
      percent: 100,
    })
    expect(toDesktopUpdateStatus({ ...downloaded, staged: true })).toEqual({
      state: 'ready',
      version: '2.0.0',
    })
    expect(toDesktopUpdateStatus({ ...downloaded, staged: null })).toEqual({
      state: 'ready',
      version: '2.0.0',
    })
  })

  it('an error wins and carries its reason', () => {
    expect(toDesktopUpdateStatus({ ...base, checking: true, error: 'feed 404' })).toEqual({
      state: 'error',
      reason: 'feed 404',
    })
  })
})

describe('toInstallResult', () => {
  it('keeps the refusal of a not-staged update and says nothing-to-install', () => {
    expect(toInstallResult(null)).toEqual({ status: 'no-update' })
    expect(toInstallResult({ kind: 'refused-not-staged' })).toEqual({
      status: 'refused-not-staged',
    })
    expect(toInstallResult({ kind: 'installing' })).toEqual({ status: 'installing' })
    expect(toInstallResult({ kind: 'failed', message: 'boom' })).toEqual({
      status: 'failed',
      message: 'boom',
    })
  })
})
