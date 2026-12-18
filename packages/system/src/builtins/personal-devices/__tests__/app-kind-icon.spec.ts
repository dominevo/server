/**
 * Both target kinds show the Dominevo logo (planning#1245): each kind descriptor and each
 * instance kind carry `iconUrl` + `iconMediaType`, and the addon serves the svg at that URL with
 * the right content type. Disarm: drop `logoOf` from a kind and its row fails; drop a route and
 * the serving row fails.
 */
import { gunzipSync } from 'node:zlib'
import { BUCKET_TARGET_KIND, type AddonHttpReply, prepareNotification } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  APP_KIND_ICON_MEDIA_TYPE,
  DOMINEVO_LOGO_SVG,
  appKindIconRoutes,
  appKindIconUrl,
} from '../notify/app-kind-icon.js'
import {
  DOMINEVO_APP_KIND,
  dominevoAppTargetKind,
  dominevoBucketTargetKind,
} from '../notify/app-target-kind.js'
import { buildAppTargetInstances } from '../notify/app-target-instances.js'
import { spyLogger } from './push-test-support.js'

const KINDS = [DOMINEVO_APP_KIND, BUCKET_TARGET_KIND]

describe('the Dominevo logo on the target kinds', () => {
  it('both target kind descriptors carry the logo and keep the fallback icon name', () => {
    for (const kind of [dominevoAppTargetKind('x'), dominevoBucketTargetKind('x')]) {
      expect(kind.iconUrl).toBe(appKindIconUrl(kind.kind))
      expect(kind.iconMediaType).toBe('image/svg+xml')
      expect(kind.icon).not.toBe('')
    }
  })

  it('both instance kinds of the targets list carry it too', async () => {
    const door = buildAppTargetInstances({
      logger: spyLogger(),
      registrations: async () => [],
      device: async () => null,
      test: async () => ({ success: true }),
      buckets: async () => [],
    })
    const kinds = (await door.describe()).kinds ?? []
    expect(kinds.map((k) => k.id).sort()).toEqual([...KINDS].sort())
    for (const kind of kinds) {
      expect(kind.iconUrl).toBe(`/addon/provider-personal-devices/icons/${kind.id}`)
      expect(kind.iconMediaType).toBe('image/svg+xml')
    }
  })

  it('serves the svg with the right content type, identity and gzip', async () => {
    const routes = appKindIconRoutes(KINDS)
    for (const kind of KINDS) {
      const route = routes.find((r) => r.path === `/icons/${kind}`)
      expect(route).toBeDefined()
      for (const accept of ['', 'gzip']) {
        const seen: { type?: string; encoding?: string; body?: unknown } = {}
        const reply: AddonHttpReply = {
          status: () => reply,
          code: () => reply,
          type: (mime) => {
            seen.type = mime
            return reply
          },
          header: (name, value) => {
            if (name === 'content-encoding') seen.encoding = value
            return reply
          },
          send: (data) => {
            seen.body = data
          },
          redirect: () => undefined,
        }
        await route?.handler(
          { params: {}, query: {}, body: undefined, headers: { 'accept-encoding': accept } },
          reply,
        )
        expect(seen.type).toBe(APP_KIND_ICON_MEDIA_TYPE)
        const bytes = seen.body
        if (!(bytes instanceof Uint8Array)) throw new Error('icon body must be raw bytes')
        const text = Buffer.from(seen.encoding === 'gzip' ? gunzipSync(bytes) : bytes).toString()
        expect(text).toBe(DOMINEVO_LOGO_SVG)
        expect(text.startsWith('<svg')).toBe(true)
      }
    }
  })
})

describe('the app kind action budget', () => {
  it('keeps more than 4 action buttons through prepare, for both kinds', () => {
    const actions = Array.from({ length: 7 }, (_v, n) => ({
      id: `a${n}`,
      label: `Action ${n}`,
      url: `https://hub.example.com/a/${n}`,
    }))
    for (const kind of [dominevoAppTargetKind('x'), dominevoBucketTargetKind('x')]) {
      const prepared = prepareNotification(kind.caps, {
        body: 'x',
        format: 'text',
        priority: 3,
        actions,
      })
      expect(prepared.actions).toHaveLength(7)
    }
  })
})
