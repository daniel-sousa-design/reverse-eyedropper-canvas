import { describe, expect, it } from 'vitest'
import { colorName, hexToRgb, hsvToRgb, labToHex, normalizeHex, rgbToHex, rgbToHsv, rgbToLab } from '../src/lib/color'
import { coverage, signatureFrom, signatureOf, similarity } from '../src/lib/match'
import { archIn, openCard, clampCamera, clampView, fit, freeSpot, gridStep, inside, limitsFor, overlaps, resize, swipe, toWorld, zoomAt } from '../src/lib/geometry'
import { fileOf, pickMixed, wordsFrom } from '../src/lib/search'
import { articQuery, channelSlug, flickrPage, hasAll, mainColors, readable, widerPreview, wikiWords } from '../src/lib/sources'
import { flickrSearch, linkTitle, readPasted } from '../src/lib/paste'
import type { Item } from '../src/lib/types'

const picture = (...parts: [string, number][]) =>
  signatureOf(parts.flatMap(([hex, n]) => Array.from({ length: n }, () => [...hexToRgb(hex), 255]).flat()))

describe('color', () => {
  it('converts both ways', () => {
    for (const hex of ['#F0862B', '#152A5C', '#000000', '#FFFFFF', '#00FF7F'])
      expect(rgbToHex(hsvToRgb(rgbToHsv(hexToRgb(hex))))).toBe(hex)
  })
  it('gives neutral colors no hue in OKLab', () => {
    const [l, a, b] = rgbToLab([255, 255, 255])
    expect(l).toBeCloseTo(1, 3)
    expect(Math.abs(a) + Math.abs(b)).toBeLessThan(0.001)
  })
  it('reads short and long codes', () => {
    expect(normalizeHex('f83')).toBe('#FF8833')
    expect(normalizeHex('#f0862b')).toBe('#F0862B')
    expect(normalizeHex('F839')).toBeNull()
  })
  it('names colors', () => {
    expect(colorName('#F0862B')).toBe('orange')
    expect(colorName('#14284F')).toBe('navy blue')
    expect(colorName('#777777')).toBe('grey')
  })
})

describe('matching', () => {
  it('scores by how much of the picture has the color', () => {
    expect(coverage(picture(['#F0862B', 70], ['#FFFFFF', 30]), '#F0862B')).toBeCloseTo(0.7)
  })
  it('counts close shades but not different colors', () => {
    expect(coverage(picture(['#E87E25', 100]), '#F0862B')).toBeGreaterThan(0.9)
    for (const other of ['#2062D8', '#F7EFD8', '#7A4A24', '#E02020', '#FCFCFC']) expect(coverage(picture([other, 100]), '#F0862B')).toBeLessThan(0.1)
  })
  it('does not take grey or beige for a pale pink', () => {
    expect(coverage(picture(['#ECBCCD', 100]), '#E8B4C8')).toBeGreaterThan(0.9)
    for (const other of ['#C8C8C8', '#DFC9A3', '#FFFFFF']) expect(coverage(picture([other, 100]), '#E8B4C8')).toBeLessThan(0.1)
  })
  it('finds pictures with the same palette', () => {
    const a = picture(['#F0862B', 50], ['#152A5C', 50])
    expect(similarity(a, picture(['#F0862B', 40], ['#152A5C', 60]))).toBeGreaterThan(0.85)
    expect(similarity(a, picture(['#2E9E44', 100]))).toBe(0)
  })
  it('mixes sources when scores are close, not when they are far apart', () => {
    const m = (source: any, score: number) => ({ source, score })
    expect(pickMixed([m('arena', 0.8), m('arena', 0.79), m('artic', 0.75)], 2).map((x) => x.source)).toEqual(['arena', 'artic'])
    expect(pickMixed([m('arena', 0.8), m('arena', 0.79), m('artic', 0.4)], 2).map((x) => x.source)).toEqual(['arena', 'arena'])
  })
  it('takes useful words from titles', () => expect(wordsFrom('The Olympic poster, Munich 1972')).toEqual(['olympic', 'poster']))
})

describe('canvas', () => {
  const item = (x: number, y: number, w: number, h: number) => ({ x, y, w, h }) as Item
  it('keeps the point under the cursor when zooming', () => {
    const c = { x: 40, y: -10, z: 0.7 }
    const a = toWorld(c, 300, 200)
    const b = toWorld(zoomAt(c, 300, 200, 2), 300, 200)
    expect(b.x).toBeCloseTo(a.x)
    expect(b.y).toBeCloseTo(a.y)
  })
  it('keeps proportions and the opposite corner when resizing', () => {
    const [r] = resize([item(10, 10, 200, 100)], 'nw', -100, 0)
    expect(r.w / r.h).toBeCloseTo(2)
    expect(r.x + r.w).toBeCloseTo(210)
    expect(r.y + r.h).toBeCloseTo(110)
  })
  it('fits everything on screen', () => {
    const c = fit([item(0, 0, 4000, 100), item(0, 3000, 10, 10)], 1000, 800)
    expect(c.x).toBeGreaterThanOrEqual(0)
    expect(4000 * c.z + c.x).toBeLessThanOrEqual(1000)
  })
  it.each([[1440, 900], [1209, 795], [1920, 1080], [390, 760]])('deals an arch of cards on a screen of %i by %i', (w, h) => {
    const cards = archIn(6, { w, h }, 64, h - 90)
    const left = cards[0].x
    const right = cards[5].x + cards[5].w
    if (w >= 780) expect((right - left) / w).toBeCloseTo(0.6, 5)
    expect(left).toBeGreaterThan(0)
    expect(left + right).toBeCloseTo(w)
    expect(cards[0].turn).toBeCloseTo(-cards[5].turn)
    expect(cards[2].y).toBeLessThan(cards[1].y)
    expect(cards[1].y).toBeLessThan(cards[0].y)
    expect(cards.every((c) => c.y >= 63.9 && c.y + c.h <= h - 90)).toBe(true)
    for (let i = 1; i < 6; i++) expect(Math.hypot(cards[i].x - cards[i - 1].x, cards[i].y - cards[i - 1].y)).toBeGreaterThan(cards[i].w * 1.1)
    expect(cards[0].w).toBe(cards[0].h)
    expect(archIn(1, { w, h }, 64, h - 90)[0]).toMatchObject({ turn: 0 })
  })
  it('opens a card 10% larger in its own proportions', () => {
    expect(openCard({ w: 300, h: 300 }, 100).w).toBeCloseTo(110)
    const tall = openCard({ w: 200, h: 300 }, 100)
    expect(tall.w).toBeCloseTo(110)
    expect(tall.h).toBeCloseTo(165)
    const long = openCard({ w: 1000, h: 100 }, 100)
    expect(long.w).toBeCloseTo(240)
    expect(long.w / long.h).toBeCloseTo(10)
  })
  it('keeps an enlarged image on screen', () => {
    const view = { w: 1000, h: 800 }
    const box = { x: 100, y: 200, w: 800, h: 400 }
    expect(clampView({ x: 50, y: 50, z: 0.7 }, box, view)).toEqual({ x: 0, y: 0, z: 1 })
    const far = clampView({ x: 9999, y: -9999, z: 3 }, box, view)
    expect(box.x * 3 + far.x).toBeCloseTo(100)
    expect((box.y + box.h) * 3 + far.y).toBeCloseTo(600)
  })
  it('keeps grid dots evenly spaced at any zoom', () => {
    for (const z of [0.02, 0.3, 1, 2.7, 8]) {
      expect(gridStep(z)).toBeGreaterThanOrEqual(16)
      expect(gridStep(z)).toBeLessThan(32)
    }
  })
})

describe('links', () => {
  it('reads pins, short pins and images', () => {
    expect(readPasted('https://www.pinterest.com/pin/12345/')).toMatchObject({ kind: 'pin', pinId: '12345' })
    expect(readPasted('https://pt.pinterest.com/pin/orange-box--987/')).toMatchObject({ kind: 'pin', pinId: '987' })
    expect(readPasted('https://pin.it/abc').kind).toBe('short-pin')
    expect(readPasted('https://example.com/a.jpg').kind).toBe('image')
    expect(readPasted('javascript:alert(1)').kind).toBe('nothing')
    expect(readPasted('hello').kind).toBe('nothing')
  })
  it('reads channel links', () => {
    expect(channelSlug('https://www.are.na/flavien-guilbaud/packaging-ht9cipj2lqm')).toBe('packaging-ht9cipj2lqm')
    expect(channelSlug('packaging-ht9cipj2lqm')).toBe('packaging-ht9cipj2lqm')
    expect(channelSlug('hello there')).toBeNull()
  })
  it('drops file names as titles', () => {
    expect(readable('367374512_24493212_n')).toBe('Untitled')
    expect(readable('scan.jpg (1378×883)')).toBe('Untitled')
    expect(readable('Munich 1972')).toBe('Munich 1972')
  })
  it('wraps red around the hue circle for the museum search', () => {
    expect(JSON.stringify(articQuery('#E02020', 'poster', [], 1))).toContain('should')
    expect(JSON.stringify(articQuery('#777777', '', [], 1))).not.toContain('color.h')
  })
})

describe('keywords', () => {
  it('needs every keyword, as whole words', () => {
    expect(hasAll('Two Burgers on a neon sign', ['burger', 'neon'])).toBe(true)
    expect(hasAll('Two Burgers on a plate', ['burger', 'neon'])).toBe(false)
    expect(hasAll('Hamburg poster', ['burger'])).toBe(false)
    expect(hasAll('Burger King box', ['burger king'])).toBe(true)
    expect(hasAll('A burger box', ['burgers', 'boxes'])).toBe(false)
  })
  it('asks for a tag and all keywords together', () => {
    expect(wikiWords('#F0862B', 'poster', ['burger'])).toBe('poster intitle:burger')
    expect(wikiWords('#F0862B', '', ['Burger', '-neon'])).toBe('burger neon')
    expect(wikiWords('#F0862B', 'poster', [])).toBe('orange poster')
    expect(JSON.stringify(articQuery('#F0862B', 'poster', ['cat', 'fish'], 1)).match(/multi_match/g)).toHaveLength(2)
  })
})

describe('canvas limits', () => {
  const view = { w: 1440, h: 900 }
  const far = { x: 9000, y: 0, w: 300, h: 300 }
  it('covers images that were placed further out', () => {
    expect(limitsFor([])).toEqual({ x: -4000, y: -4000, w: 8000, h: 8000 })
    expect(overlaps(limitsFor([far]), far)).toBe(true)
    expect(inside([far], limitsFor([far]))).toEqual([far])
  })
  it('keeps the camera on the canvas', () => {
    const l = limitsFor([])
    const c = { x: 700, y: 400, z: 1 }
    expect(clampCamera(c, l, view)).toEqual(c)
    expect(clampCamera({ x: 99999, y: -99999, z: 1 }, l, view)).toEqual({ x: 4080, y: 900 - 4080, z: 1 })
    const out = clampCamera({ x: 0, y: 0, z: 0.001 }, l, view)
    expect(out.z * l.w).toBeCloseTo(740)
    expect([out.x, out.y]).toEqual([720, 450])
  })
  it('moves and resizes images only inside it', () => {
    const l = limitsFor([])
    const a = { id: 'a', x: 3900, y: 0, w: 200, h: 100 } as Item
    const b = { id: 'b', x: 3600, y: 0, w: 200, h: 100 } as Item
    expect(inside([a, b], l).map((i) => i.x)).toEqual([3800, 3500])
    expect(resize([b], 'se', 5000, 0, l)[0]).toMatchObject({ x: 3600, w: 400, h: 200 })
  })
})

describe('Flickr', () => {
  it('links to the photo itself', () => {
    expect(flickrPage('<a href="https://www.flickr.com/photos/12587661@N06/8378154084/">x</a>')).toBe('https://www.flickr.com/photos/12587661@N06/8378154084')
    expect(flickrPage('Own work, see https://example.com/flickr.com/photos')).toBe('')
  })
  it('searches Flickr by the nearest of its colors', () => {
    expect(flickrSearch('#F0862B', 'burger')).toBe('https://www.flickr.com/search/?text=burger&color_codes=2')
    expect(flickrSearch('#0F65D5', '')).toContain('color_codes=8')
  })
  it('asks for a preview no wider than the original', () => {
    const t = 'https://upload.wikimedia.org/thumb/a/ab/X.jpg/500px-X.jpg'
    expect(widerPreview(t, 4000)).toContain('/1280px-')
    expect(widerPreview(t, 1000)).toContain('/960px-')
    expect(widerPreview(t, 700)).toBe(t)
  })
})

it('tells pictures apart by their address', () => {
  const t = 'https://thumb.wikimedia.org/x/500px-A.jpg'
  expect(fileOf(`${t}?utm_source=a`)).toBe(fileOf(`${t}?utm_source=b`))
  expect(fileOf('https://a.supabase.co/images?archive=one')).not.toBe(fileOf('https://a.supabase.co/images?archive=two'))
})

it('names a link by its address', () => {
  expect(linkTitle('https://the-brandidentity.com/project/burger-as-a-cultural-icon')).toBe('Burger as a cultural icon')
  expect(linkTitle('https://m.itsnicethat.com/original_images/Calma__Chicha.jpg?class=w640')).toBe('Calma Chicha')
  expect(linkTitle('https://www.example.com/')).toBe('example.com')
  expect(linkTitle('https://example.com/p/100%/8123')).toBe('example.com')
})
it('takes an address without https', () => {
  expect(readPasted('example.com/a.jpg')).toEqual({ kind: 'image', url: 'https://example.com/a.jpg' })
  expect(readPasted('and/or this').kind).toBe('nothing')
})
it('finds a free place beside what is there', () => {
  const room = { x: 0, y: 0, w: 500, h: 300 }
  const r = { x: 200, y: 100, w: 100, h: 100 }
  expect(freeSpot(r, [], room, 20)).toEqual(r)
  const next = freeSpot(r, [r], room, 20)
  expect([next.x, next.y]).toEqual([80, 100])
  // A full screen still never hides one image exactly behind another.
  const full = [{ ...room }, r]
  expect(freeSpot(r, full, room, 20)).toMatchObject({ x: 220, y: 120 })
})

it('matches a picture from its measured colors alone', () => {
  const orange = [...rgbToLab(hexToRgb('#F0862B')), 0.7]
  const near = [...rgbToLab(hexToRgb('#F2882D')), 0.1]
  const white = [...rgbToLab([255, 255, 255]), 0.2]
  const sig = signatureFrom([...orange, ...white, ...near])
  expect(coverage(sig, '#F0862B')).toBeCloseTo(0.8, 1)
  expect(coverage(sig, '#152A5C')).toBeLessThan(0.05)
  expect(mainColors([...orange, ...white, ...near])).toEqual([['#F0862B', 0.8], ['#FFFFFF', 0.2]])
  for (const hex of ['#152A5C', '#00FF7F']) expect(labToHex(rgbToLab(hexToRgb(hex)))).toBe(hex)
})
it('keeps link cards to two of six when there is enough else', () => {
  const list = [...Array(6)].flatMap(() => [{ source: 'brandnew' as const, score: 1 }, { source: 'arena' as const, score: 0.8 }])
  expect(pickMixed(list, 6).filter((m) => m.source === 'brandnew')).toHaveLength(2)
  expect(pickMixed(list.filter((m) => m.source === 'brandnew'), 6)).toHaveLength(6)
})

it('moves one image per sideways swipe', () => {
  const run = (list: [number, number][]) => {
    let state = { sum: 0, last: 0, time: -1000, done: false }
    return list.reduce((n, [dx, t]) => {
      const r = swipe(state, dx, t)
      state = r.state
      return n + r.step
    }, 0)
  }
  // One swipe with a long tail.
  const tail = [8, 30, 60, 50, 40, 30, 20, 12, 7, 4, 2, 1].map((dx, i): [number, number] => [dx, i * 16])
  expect(run(tail)).toBe(1)
  // A second swipe before the first has died down, then one the other way.
  expect(run([...tail.slice(0, 9), [40, 150], [60, 166]])).toBe(2)
  expect(run([...tail, [-20, 200], [-40, 216]])).toBe(0)
  // Separate notches of a mouse wheel.
  expect(run([[100, 0], [100, 150], [100, 300]])).toBe(3)
  expect(run([[3, 0], [4, 16]])).toBe(0)
})
