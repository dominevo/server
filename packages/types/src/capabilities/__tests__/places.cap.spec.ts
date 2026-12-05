import { describe, expect, it } from 'vitest'
import { PlaceInputSchema, PlaceSchema, placesCapability } from '../places.cap.js'

const base = { name: 'Office', latitude: 45.1, longitude: 9.2 }

describe('places cap', () => {
  it('radius below 50 refused', () => {
    expect(PlaceInputSchema.safeParse({ ...base, radiusM: 49 }).success).toBe(false)
    expect(PlaceInputSchema.safeParse({ ...base, radiusM: 50 }).success).toBe(true)
    expect(PlaceInputSchema.safeParse({ ...base, radiusM: 60.5 }).success).toBe(false)
  })

  it('default radius 150', () => {
    const parsed = PlaceInputSchema.parse(base)
    expect(parsed.radiusM).toBe(150)
  })

  it('bounds name and coordinates', () => {
    expect(PlaceInputSchema.safeParse({ ...base, name: '' }).success).toBe(false)
    expect(PlaceInputSchema.safeParse({ ...base, name: 'x'.repeat(65) }).success).toBe(false)
    expect(PlaceInputSchema.safeParse({ ...base, latitude: 90.1 }).success).toBe(false)
    expect(PlaceInputSchema.safeParse({ ...base, longitude: -180.1 }).success).toBe(false)
    expect(PlaceSchema.safeParse({ ...base, id: 'p1', radiusM: 150 }).success).toBe(true)
  })

  it('is a system singleton; writes are admin, membership answers null for unknown', () => {
    expect(placesCapability.scope).toBe('system')
    expect(placesCapability.mode).toBe('singleton')
    expect(placesCapability.methods.upsert.auth).toBe('admin')
    expect(placesCapability.methods.remove.auth).toBe('admin')
    // Per-device presence is personal data: viewers get it through the presence cap.
    expect(placesCapability.methods.getMembership.auth).toBe('admin')
    const out = placesCapability.methods.getMembership.output.parse({
      placeIds: [],
      lastFixAt: null,
      presence: null,
    })
    expect(out.lastFixAt).toBeNull()
  })
})
