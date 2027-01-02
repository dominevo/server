import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as root from '../../index.js'
import * as page from '../index.js'

const FOLDER = fileURLToPath(new URL('../', import.meta.url))

const EXPORTS: readonly string[] = [
  'AudioLevelValueSchema',
  'BoxesValueSchema',
  'HUB_TO_PAGE_KINDS',
  'HubMessageSchema',
  'LIVE_PROTOCOL_DEFAULT_QUERY',
  'LIVE_PROTOCOL_DEFAULT_WORDS',
  'LIVE_SESSIONS_ENDED_MAX',
  'LIVE_SESSION_STREAMS_MAX',
  'LIVE_TEST_DEFAULT_S',
  'LIVE_TEST_LINES',
  'LIVE_TEST_MAX_S',
  'LiveHubSideSchema',
  'LiveProtocolDefaultAnswerSchema',
  'LiveProtocolDefaultSchema',
  'LiveReceivingSideSchema',
  'LiveSessionConnectionSchema',
  'LiveSessionStreamSchema',
  'LiveSessionsAnswerSchema',
  'LiveSoundCarriedSchema',
  'LiveSoundConnectionSchema',
  'LiveSoundMoveSchema',
  'LiveSoundPlaceSchema',
  'LiveSoundTravelSchema',
  'LiveTestLineNameSchema',
  'LiveTestLineSchema',
  'LiveTestReportSchema',
  'LiveTestRequestSchema',
  'LiveTestResultSchema',
  'LiveTestScenarioSchema',
  'LiveTimelineEventSchema',
  'MEDIA_CHANNEL_OFFER_MAX_CHARS',
  'MEDIA_CHANNEL_OPEN_MAX_MS',
  'MEDIA_CLOSE_CODES',
  'MEDIA_FEATURES',
  'MEDIA_FILLER_CODE',
  'MEDIA_HEADER_BYTES',
  'MEDIA_KIND_CODES',
  'MEDIA_KIND_MAX_BYTES',
  'MEDIA_MAX_NALS',
  'MEDIA_MAX_PIECES',
  'MEDIA_MAX_RATE',
  'MEDIA_MAX_WAITING_BYTES',
  'MEDIA_MAX_WAITING_MESSAGES',
  'MEDIA_MIN_RATE',
  'MEDIA_PIECE_MAX_BYTES',
  'MEDIA_SOCKET_ROUTE',
  'MEDIA_SUBPROTOCOL',
  'MEDIA_TEXT_MAX_CHARS',
  'MEDIA_UNIT_MAX_BYTES',
  'MEDIA_WAITING_PIECE_COST',
  'MediaAcceptSchema',
  'MediaByeReasonSchema',
  'MediaLimitsSchema',
  'MediaQualitySchema',
  'MediaReassembler',
  'MediaRefusalWordSchema',
  'MediaStartSchema',
  'MediaViewSizeSchema',
  'MotionRawValueSchema',
  'MotionValueSchema',
  'OccupancyValueSchema',
  'OsdValueSchema',
  'PAGE_TO_HUB_KINDS',
  'PageMessageSchema',
  'ParkedItemSchema',
  'ParkedValueSchema',
  'ReceivingMeter',
  'RingingValueSchema',
  'SOUND_CONNECTION_QUERY',
  'STREAM_VALUES_MAX_ASKED',
  'STREAM_VALUES_MAX_BYTES',
  'STREAM_VALUES_MAX_ITEMS',
  'STREAM_VALUES_MAX_LINES',
  'STREAM_VALUE_KINDS',
  'STREAM_VALUE_REFUSALS',
  'StreamBoxSchema',
  'StreamRectSchema',
  'StreamValueRefusedSchema',
  'StreamValueWordSchema',
  'ViewersValueSchema',
  'decodeAudioConfig',
  'decodeHubMessage',
  'decodeMediaMessage',
  'decodePageMessage',
  'decodeVideoConfig',
  'encodeAudioConfig',
  'encodeMediaFiller',
  'encodeMediaMessage',
  'encodeMediaPieces',
  'encodeMediaText',
  'encodeVideoConfig',
  'isStreamValueKind',
  'joinNalUnits',
  'mediaByeReasonOf',
  'readStreamValues',
  'splitNalUnits',
  'withoutReordering',
  'withoutReorderingInSets',
  'wrapMediaRun',
]

describe('the entry of the media protocol', () => {
  it('exports exactly these values', () => {
    expect(Object.keys(page).toSorted()).toEqual(EXPORTS)
  })

  it('is the same code for a page and, through the root entry, for the hub', () => {
    const shared = new Map<string, unknown>(Object.entries(root))
    for (const [name, value] of Object.entries(page)) expect(shared.get(name)).toBe(value)
  })

  it('is published under its own name, built from this folder', () => {
    const text = (path: string): string => readFileSync(`${FOLDER}../../${path}`, 'utf8')
    const manifest: unknown = JSON.parse(text('package.json'))
    expect(manifest).toHaveProperty(['exports', './media-protocol'], {
      types: './dist/media-protocol/index.d.ts',
      module: './dist/esm/media-protocol.mjs',
      import: './dist/media-protocol.mjs',
      require: './dist/media-protocol.js',
    })
    expect(text('build-entries.ts')).toContain("'media-protocol': 'src/media-protocol/index.ts'")
  })
})

describe('the media protocol runs in a page and in Node alike', () => {
  const files = readdirSync(FOLDER).filter((name) => name.endsWith('.ts'))

  it('looks at the real files', () => {
    expect(files).toContain('header.ts')
    expect(files.length).toBeGreaterThan(8)
  })

  it.each(files)('%s names no API of only one of them', (name) => {
    const code = readFileSync(`${FOLDER}${name}`, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(
      /\b(Buffer|process|require|window|document|navigator|Blob|WebSocket|RTC\w+|TextEncoder|TextDecoder|atob|btoa)\b|node:/,
    )
  })
})
