import { describe, expect, it } from 'vitest'
import {
  callableThatAreBlocked,
  staleEntries,
} from '../../packages/develop/src/mcp/api-call-policy.js'
import { classificationReport } from '../check-api-catalogue-classified.js'

describe('classificationReport', () => {
  it('fails on a mutation no class covers, and ignores queries', () => {
    const report = classificationReport([
      { path: 'tags.ensureTag', kind: 'mutation' },
      { path: 'lockControl.unlock', kind: 'mutation' },
      { path: 'brandNew.doThing', kind: 'mutation' },
      { path: 'brandNew.list', kind: 'query' },
    ])
    expect(report.unclassified).toEqual(['brandNew.doThing'])
    expect(report.counts).toMatchObject({
      callable: 1,
      blocked: 1,
      unclassified: 1,
    })
  })

  it('reports a callable entry that reads as destructive', () => {
    expect(
      classificationReport([], { destructiveCallable: ['tags.deleteTag'] }).destructiveCallable,
    ).toEqual(['tags.deleteTag'])
  })

  it('reports a callable entry that sits in a blocked router', () => {
    expect(
      classificationReport([], { blockedCallable: ['lockControl.unlock'] }).blockedCallable,
    ).toEqual(['lockControl.unlock'])
    expect(callableThatAreBlocked()).toEqual([])
  })

  it('reports a callable entry the catalogue no longer has (renamed or removed)', () => {
    const report = classificationReport([{ path: 'tags.setStyle', kind: 'mutation' }])
    expect(report.stale).toContain('tags.ensureTag')
    expect(report.stale).not.toContain('tags.setStyle')
    const present = classificationReport([{ path: 'tags.ensureTag', kind: 'mutation' }])
    expect(present.stale).not.toContain('tags.ensureTag')
  })

  it('reports a curated entry the catalogue no longer has', () => {
    const stale = staleEntries(new Set(['tags.ensureTag']))
    expect(stale).toContain('addons.uninstallPackage')
    expect(staleEntries(new Set(['addons.uninstallPackage']))).not.toContain(
      'addons.uninstallPackage',
    )
  })
})
