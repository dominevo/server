import { describe, expect, it } from 'vitest'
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
    expect(classificationReport([], ['tags.deleteTag']).destructiveCallable).toEqual([
      'tags.deleteTag',
    ])
  })
})
