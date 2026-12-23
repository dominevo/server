import { describe, expect, it } from 'vitest'
import { EN, IT } from '../i18n/index.js'
import { PROBLEM_CAUSES, PROBLEM_MOMENTS, problemOf, reasonOfError } from '../net-problem.js'

describe('a problem is a sentence and a next step, with the technical text kept apart', () => {
  it('a folder that is gone says so and keeps the code as the detail', () => {
    const p = problemOf('open', 'not-found', 'no such file or folder')
    expect(p.titleKey).toBe('net.problem.open.title')
    expect(p.bodyKey).toBe('net.problem.cause.gone')
    expect(p.detail).toBe('not-found · no such file or folder')
  })
  it('an upload cut by the gateway is an interrupted link, not a code', () => {
    const p = problemOf('upload', 'http-502', null)
    expect(p.bodyKey).toBe('net.problem.cause.interrupted')
    expect(p.detail).toBe('http-502')
  })
  it('a bridge node that is away is named as the cause', () => {
    for (const reason of ['node-offline', 'node-unreachable', 'dial-failed'])
      expect(problemOf('paste', reason, null).bodyKey).toBe('net.problem.cause.bridge')
  })
  it('a machine that does not answer, a refused sign-in, a taken name and a read-only share each have a cause', () => {
    expect(problemOf('open', 'unreachable', null).bodyKey).toBe('net.problem.cause.silent')
    expect(problemOf('open', 'sign-in-failed', null).bodyKey).toBe('net.problem.cause.signIn')
    expect(problemOf('upload', 'exists', null).bodyKey).toBe('net.problem.cause.exists')
    expect(problemOf('remove', 'read-only', null).bodyKey).toBe('net.problem.cause.readOnly')
  })
  it('a changed fingerprint keeps its own warning and is never folded into a softer cause', () => {
    expect(problemOf('open', 'host-key-changed', null).bodyKey).toBe('net.problem.cause.keyChanged')
    expect(problemOf('open', 'host-key-unknown', null).bodyKey).toBe('net.problem.cause.keyUnknown')
  })
  it('an unnamed reason is the general cause and its text is still the detail', () => {
    const p = problemOf('save', null, 'TRPCClientError: boom')
    expect(p.bodyKey).toBe('net.problem.cause.other')
    expect(p.detail).toBe('TRPCClientError: boom')
    expect(problemOf('save', null, null).detail).toBeNull()
  })
  it('a detail equal to the reason is not said twice', () => {
    expect(problemOf('open', 'not-found', 'not-found').detail).toBe('not-found')
  })
  it('an error message that is a status or a named reason is read as that reason', () => {
    expect(reasonOfError(new Error('http-502'))).toBe('http-502')
    expect(reasonOfError(new Error('node-offline'))).toBe('node-offline')
    expect(reasonOfError(new Error('Failed to fetch'))).toBe('network')
    expect(reasonOfError(new Error('something odd happened'))).toBeNull()
    expect(problemOf('download', 'network', null).bodyKey).toBe('net.problem.cause.interrupted')
  })
  it('both catalogs carry every moment and every cause', () => {
    for (const catalog of [EN, IT]) {
      for (const moment of PROBLEM_MOMENTS)
        expect(catalog.strings[`net.problem.${moment}.title`]).toBeDefined()
      for (const cause of PROBLEM_CAUSES)
        expect(catalog.strings[`net.problem.cause.${cause}`]).toBeDefined()
    }
  })
})
