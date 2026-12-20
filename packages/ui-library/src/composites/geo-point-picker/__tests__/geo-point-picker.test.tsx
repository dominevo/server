import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GeoPointPicker } from '../GeoPointPicker'
import { distanceM } from '../geo'

// The hub's geocoder, as the generated hook gives it. The browser never contacts a geocoder.
const geocoder = vi.hoisted(() => {
  interface Answer {
    data?: unknown
    isError?: boolean
    isFetching?: boolean
  }
  return {
    calls: [] as { input: Record<string, unknown>; enabled: boolean }[],
    answer: {} as Answer,
  }
})
vi.mock('../../../generated/system-hooks', () => ({
  useGeocoderSearch: (input: Record<string, unknown>, options: { enabled: boolean }) => {
    geocoder.calls.push({ input, enabled: options.enabled })
    return options.enabled
      ? { data: undefined, isError: false, isFetching: false, ...geocoder.answer }
      : { data: undefined, isError: false, isFetching: false }
  },
}))

// A recording stand-in for Leaflet: jsdom has no layout, so the behaviours under test are the
// calls the component makes and the handlers it registers, not tiles on a canvas.
const fake = vi.hoisted(() => {
  type Handler = (event: Record<string, unknown>) => void
  class Evented {
    handlers: Record<string, Handler> = {}
    on(name: string, handler: Handler): this {
      this.handlers[name] = handler
      return this
    }
    off(name: string): this {
      delete this.handlers[name]
      return this
    }
    fire(name: string, event: Record<string, unknown> = {}): void {
      this.handlers[name]?.(event)
    }
  }
  class Layer extends Evented {
    kind = ''
    latlng: [number, number] = [0, 0]
    options: Record<string, unknown> = {}
    radius = 0
    tooltip: string | null = null
    setRadius(r: number): this {
      this.radius = r
      return this
    }
    setLatLng(l: { lat: number; lng: number }): this {
      this.latlng = [l.lat, l.lng]
      return this
    }
    getLatLng(): { lat: number; lng: number } {
      return { lat: this.latlng[0], lng: this.latlng[1] }
    }
    bindTooltip(text: string): this {
      this.tooltip = text
      return this
    }
    getBounds(): { ring: [number, number]; radius: number } {
      return { ring: this.latlng, radius: this.radius }
    }
    addTo(group: Group): this {
      group.layers.push(this)
      return this
    }
  }
  class Group {
    layers: Layer[] = []
    addTo(): this {
      return this
    }
    clearLayers(): this {
      this.layers = []
      return this
    }
  }
  class MapStub extends Evented {
    removed = false
    view: { center: [number, number]; zoom: number } | null = null
    setView(center: [number, number], zoom: number): this {
      this.view = { center, zoom }
      return this
    }
    fitted: unknown = null
    fitBounds(bounds: unknown): this {
      this.fitted = bounds
      return this
    }
    panTo(): this {
      return this
    }
    getBounds(): { contains: () => boolean } {
      return { contains: () => true }
    }
    invalidateSize(): this {
      return this
    }
    remove(): this {
      this.removed = true
      return this
    }
  }
  const state = {
    map: null as MapStub | null,
    group: null as Group | null,
    tile: null as { url: string; options: Record<string, unknown> } | null,
  }
  const made = (
    kind: string,
    latlng: [number, number],
    options: Record<string, unknown>,
  ): Layer => {
    const layer = new Layer()
    layer.kind = kind
    layer.latlng = latlng
    layer.options = options
    if (typeof options.radius === 'number') layer.radius = options.radius
    return layer
  }
  const module = {
    map: () => {
      state.map = new MapStub()
      return state.map
    },
    tileLayer: (url: string, options: Record<string, unknown>) => {
      state.tile = { url, options }
      return { addTo: () => undefined }
    },
    layerGroup: () => {
      state.group = new Group()
      return state.group
    },
    circle: (l: [number, number], options: Record<string, unknown>) => made('circle', l, options),
    circleMarker: (l: [number, number], options: Record<string, unknown>) =>
      made('circleMarker', l, options),
    marker: (l: [number, number], options: Record<string, unknown>) => made('marker', l, options),
    divIcon: (options: Record<string, unknown>) => options,
    latLng: (lat: number, lng: number) => ({ lat, lng }),
    latLngBounds: (points: [number, number][]) => ({ points }),
  }
  return { state, module }
})

vi.mock('leaflet', () => fake.module)

const tile = { tileUrl: 'https://tiles.test/{z}/{x}/{y}.png', attribution: 'Tiles by test' }
const kinds = (kind: string) => fake.state.group?.layers.filter((l) => l.kind === kind) ?? []

beforeEach(() => {
  geocoder.calls.length = 0
  geocoder.answer = {}
  fake.state.map = null
  fake.state.group = null
  fake.state.tile = null
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('GeoPointPicker', () => {
  it('sets the point on a click with the 150 m default radius', () => {
    const onChange = vi.fn()
    render(<GeoPointPicker {...tile} value={null} onChange={onChange} />)
    fake.state.map?.fire('click', { latlng: { lat: 45.1, lng: 9.2 } })
    expect(onChange).toHaveBeenCalledWith({ latitude: 45.1, longitude: 9.2, radiusM: 150 })
  })

  it('keeps the current radius when the point moves', () => {
    const onChange = vi.fn()
    render(
      <GeoPointPicker
        {...tile}
        value={{ latitude: 45, longitude: 9, radiusM: 300 }}
        onChange={onChange}
      />,
    )
    fake.state.map?.fire('click', { latlng: { lat: 45.2, lng: 9.3 } })
    expect(onChange).toHaveBeenCalledWith({ latitude: 45.2, longitude: 9.3, radiusM: 300 })
  })

  it('ignores clicks in read-only mode', () => {
    const onChange = vi.fn()
    render(<GeoPointPicker {...tile} value={null} readOnly onChange={onChange} />)
    fake.state.map?.fire('click', { latlng: { lat: 45.1, lng: 9.2 } })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('never lets the radius ring go below 50 m', () => {
    const onChange = vi.fn()
    render(
      <GeoPointPicker
        {...tile}
        value={{ latitude: 45, longitude: 9, radiusM: 200 }}
        onChange={onChange}
      />,
    )
    const handle = kinds('marker')[0]
    expect(handle).toBeDefined()
    // about 10 m east of the centre: far below the floor.
    handle?.setLatLng({ lat: 45, lng: 9.00013 })
    handle?.fire('drag')
    expect(kinds('circle')[0]?.radius).toBe(50)
    handle?.fire('dragend')
    expect(onChange).toHaveBeenLastCalledWith({ latitude: 45, longitude: 9, radiusM: 50 })
  })

  it('commits a dragged radius above the floor, rounded to the metre', () => {
    const onChange = vi.fn()
    render(
      <GeoPointPicker
        {...tile}
        value={{ latitude: 45, longitude: 9, radiusM: 200 }}
        onChange={onChange}
      />,
    )
    const handle = kinds('marker')[0]
    handle?.setLatLng({ lat: 45, lng: 9.005 })
    handle?.fire('dragend')
    const expected = Math.round(
      distanceM({ latitude: 45, longitude: 9 }, { latitude: 45, longitude: 9.005 }),
    )
    expect(expected).toBeGreaterThan(300)
    expect(onChange).toHaveBeenLastCalledWith({ latitude: 45, longitude: 9, radiusM: expected })
  })

  it('offers no ring handle in read-only mode', () => {
    render(
      <GeoPointPicker {...tile} readOnly value={{ latitude: 45, longitude: 9, radiusM: 200 }} />,
    )
    expect(kinds('marker')).toHaveLength(0)
    expect(kinds('circle')).toHaveLength(1)
  })

  it('shows no address search while address lookup is off', () => {
    render(<GeoPointPicker {...tile} value={null} geocoderHost={null} />)
    expect(screen.queryByRole('search')).toBeNull()
  })

  it('searches through the hub, never the browser, and sets the picked place', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    geocoder.answer = {
      data: {
        state: 'ok',
        results: [{ displayName: 'Via Roma 1', latitude: 45.5, longitude: 9.5 }],
      },
    }
    const onChange = vi.fn()
    render(<GeoPointPicker {...tile} value={null} onChange={onChange} geocoderHost="geo.test" />)
    expect(geocoder.calls.every((c) => !c.enabled)).toBe(true)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'via roma' } })
    expect(geocoder.calls.every((c) => !c.enabled)).toBe(true)
    fireEvent.submit(screen.getByRole('search'))
    const hit = await screen.findByText('Via Roma 1')
    const asked = geocoder.calls.filter((c) => c.enabled)
    expect(asked.at(-1)?.input).toMatchObject({ query: 'via roma', limit: 5 })
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(hit)
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({ latitude: 45.5, longitude: 9.5, radiusM: 150 }),
    )
    expect(fake.state.map?.view?.center).toEqual([45.5, 9.5])
  })

  it('draws no accuracy circle for a marker with unknown accuracy', () => {
    render(
      <GeoPointPicker
        {...tile}
        value={null}
        readOnly
        markers={[
          { id: 'a', latitude: 45, longitude: 9, accuracyM: null, label: 'Phone' },
          { id: 'b', latitude: 45.1, longitude: 9.1, accuracyM: 25, label: 'Car' },
        ]}
      />,
    )
    expect(kinds('circleMarker')).toHaveLength(2)
    const circles = kinds('circle')
    expect(circles).toHaveLength(1)
    expect(circles[0]?.radius).toBe(25)
  })

  it('draws no marker at all for a null value (never 0,0)', () => {
    render(<GeoPointPicker {...tile} value={null} />)
    expect(kinds('circleMarker')).toHaveLength(0)
    expect(kinds('circle')).toHaveLength(0)
    expect(kinds('marker')).toHaveLength(0)
  })

  it('wires the tile URL and keeps the attribution visible', () => {
    render(<GeoPointPicker {...tile} value={null} />)
    expect(fake.state.tile?.url).toBe(tile.tileUrl)
    expect(fake.state.tile?.options.attribution).toBe(tile.attribution)
  })

  it('does not redraw the layers on a re-render with the same props', () => {
    const value = { latitude: 45, longitude: 9, radiusM: 200 }
    const { rerender } = render(<GeoPointPicker {...tile} value={value} />)
    const before = fake.state.group?.layers.slice()
    expect(before?.length).toBeGreaterThan(0)
    rerender(<GeoPointPicker {...tile} value={value} />)
    expect(fake.state.group?.layers).toEqual(before)
    expect(fake.state.group?.layers.every((l, i) => l === before?.[i])).toBe(true)
  })

  it('frames the value again after the map is rebuilt for a new tile URL', () => {
    const value = { latitude: 45, longitude: 9, radiusM: 200 }
    const { rerender } = render(<GeoPointPicker {...tile} value={value} />)
    rerender(
      <GeoPointPicker {...tile} tileUrl="https://other.test/{z}/{x}/{y}.png" value={value} />,
    )
    expect(fake.state.map?.view?.center).toEqual([45, 9])
  })

  it('says the search failed when the hub answers failed', async () => {
    geocoder.answer = { data: { state: 'failed', results: [] } }
    render(<GeoPointPicker {...tile} value={null} geocoderHost="geo.test" />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'x' } })
    fireEvent.submit(screen.getByRole('search'))
    expect(await screen.findByText('Search failed')).toBeDefined()
  })

  it('says the search failed when the call itself fails', async () => {
    geocoder.answer = { isError: true }
    render(<GeoPointPicker {...tile} value={null} geocoderHost="geo.test" />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'x' } })
    fireEvent.submit(screen.getByRole('search'))
    expect(await screen.findByText('Search failed')).toBeDefined()
  })

  it('says there are no results for an answered, empty search', async () => {
    geocoder.answer = { data: { state: 'ok', results: [] } }
    render(<GeoPointPicker {...tile} value={null} geocoderHost="geo.test" />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'x' } })
    fireEvent.submit(screen.getByRole('search'))
    expect(await screen.findByText('No results')).toBeDefined()
  })

  it('disables the search button while the hub is answering', async () => {
    geocoder.answer = { isFetching: true }
    render(<GeoPointPicker {...tile} value={null} geocoderHost="geo.test" />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'via roma' } })
    fireEvent.submit(screen.getByRole('search'))
    const button = await screen.findByRole('button', { name: 'Searching…' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  it('names the geocoder host in a note under the search', () => {
    render(<GeoPointPicker {...tile} value={null} geocoderHost="geo.test" />)
    expect(screen.getByText('The address you search for is sent to geo.test.')).toBeDefined()
  })

  describe('use current position', () => {
    type Success = (pos: { coords: { latitude: number; longitude: number } }) => void
    type Failure = (err: { code: number }) => void
    const setGeolocation = (value: unknown): void => {
      Object.defineProperty(navigator, 'geolocation', { value, configurable: true })
    }
    afterEach(() => {
      Reflect.deleteProperty(navigator, 'geolocation')
    })

    it('is hidden when the browser has no geolocation', () => {
      Reflect.deleteProperty(navigator, 'geolocation')
      render(<GeoPointPicker {...tile} value={null} locate />)
      expect(screen.queryByRole('button', { name: 'Use current position' })).toBeNull()
    })

    it('is not offered unless the caller asks for it: a stored position never asks the browser', () => {
      const getCurrentPosition = vi.fn()
      setGeolocation({ getCurrentPosition })
      render(<GeoPointPicker {...tile} value={{ latitude: 1, longitude: 2, radiusM: 100 }} />)
      expect(screen.queryByRole('button', { name: 'Use current position' })).toBeNull()
      expect(getCurrentPosition).not.toHaveBeenCalled()
    })

    it('centres the map and sets the point on a fix, asking for one high accuracy read', () => {
      const getCurrentPosition = vi.fn((ok: Success, _fail: Failure, _options: object) =>
        ok({ coords: { latitude: 45.4, longitude: 9.1 } }),
      )
      setGeolocation({ getCurrentPosition })
      const onChange = vi.fn()
      render(<GeoPointPicker {...tile} value={null} locate onChange={onChange} />)
      fireEvent.click(screen.getByRole('button', { name: 'Use current position' }))
      expect(onChange).toHaveBeenCalledWith({ latitude: 45.4, longitude: 9.1, radiusM: 150 })
      expect(fake.state.map?.view?.center).toEqual([45.4, 9.1])
      expect(getCurrentPosition.mock.calls[0]?.[2]).toMatchObject({
        enableHighAccuracy: true,
        timeout: 10_000,
      })
    })

    it('is never offered on a read-only map, even when asked for', () => {
      const getCurrentPosition = vi.fn()
      setGeolocation({ getCurrentPosition })
      render(<GeoPointPicker {...tile} value={null} readOnly locate />)
      expect(screen.queryByRole('button', { name: 'Use current position' })).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(getCurrentPosition).not.toHaveBeenCalled()
    })

    it.each([
      [1, 'Location access was denied. Allow it for this site in your browser settings.'],
      [2, 'Your position could not be determined.'],
      [3, 'Finding your position took too long. Try again.'],
    ])('says why on error code %i and sets no point', (code, message) => {
      setGeolocation({
        getCurrentPosition: (_ok: Success, fail: Failure) => fail({ code }),
      })
      const onChange = vi.fn()
      render(<GeoPointPicker {...tile} value={null} locate onChange={onChange} />)
      fireEvent.click(screen.getByRole('button', { name: 'Use current position' }))
      expect(screen.getByRole('alert').textContent).toBe(message)
      expect(onChange).not.toHaveBeenCalled()
    })

    it('explains an insecure page without calling the browser', () => {
      const getCurrentPosition = vi.fn()
      setGeolocation({ getCurrentPosition })
      Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true })
      try {
        render(<GeoPointPicker {...tile} value={null} locate />)
        fireEvent.click(screen.getByRole('button', { name: 'Use current position' }))
        expect(screen.getByRole('alert').textContent).toContain('HTTPS')
        expect(getCurrentPosition).not.toHaveBeenCalled()
      } finally {
        Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
      }
    })
  })

  describe('back to the position', () => {
    const reset = (): HTMLElement => screen.getByRole('button', { name: 'Back to the position' })

    it('recentres and rezooms on a point without a radius after the view moved away', () => {
      render(
        <GeoPointPicker {...tile} value={{ latitude: 45, longitude: 9, radiusM: null }} readOnly />,
      )
      fake.state.map?.setView([10, 10], 3)
      fireEvent.click(reset())
      expect(fake.state.map?.view).toEqual({ center: [45, 9], zoom: 16 })
    })

    it('frames the whole circle of a point with a radius', () => {
      render(<GeoPointPicker {...tile} value={{ latitude: 45, longitude: 9, radiusM: 400 }} />)
      fake.state.map?.setView([10, 10], 3)
      fireEvent.click(reset())
      expect(fake.state.map?.fitted).toEqual({ ring: [45, 9], radius: 400 })
    })

    it('never changes the value', () => {
      const onChange = vi.fn()
      render(
        <GeoPointPicker
          {...tile}
          value={{ latitude: 45, longitude: 9, radiusM: 400 }}
          onChange={onChange}
        />,
      )
      fireEvent.click(reset())
      expect(onChange).not.toHaveBeenCalled()
    })

    it('frames the markers when there is no point', () => {
      const markers = [
        { id: 'a', latitude: 1, longitude: 2, accuracyM: null, label: 'A' },
        { id: 'b', latitude: 3, longitude: 4, accuracyM: null, label: 'B' },
      ]
      render(<GeoPointPicker {...tile} value={null} markers={markers} readOnly />)
      fireEvent.click(reset())
      expect(fake.state.map?.fitted).toEqual({
        points: [
          [1, 2],
          [3, 4],
        ],
      })
    })

    it('is not drawn with nothing to go back to', () => {
      render(<GeoPointPicker {...tile} value={null} />)
      expect(screen.queryByRole('button', { name: 'Back to the position' })).toBeNull()
    })
  })

  it('removes the map on unmount', () => {
    const { unmount } = render(<GeoPointPicker {...tile} value={null} />)
    const map = fake.state.map
    unmount()
    expect(map?.removed).toBe(true)
  })
})
