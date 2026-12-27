import { describe, expect, it } from 'vitest'
import { colorName, hexToRgb, hsvToRgb, normalizeHex, rgbToHex, rgbToHsv, rgbToLab } from '../src/lib/color'
import { coverage, signatureOf, similarity } from '../src/lib/match'
import { fit, overlaps, resize, slotsAbove, slotsAround, toWorld, zoomAt } from '../src/lib/geometry'
import { pickMixed, wordsFrom } from '../src/lib/search'
import { articQuery, channelSlug, readable } from '../src/lib/sources'
import { readPasted } from '../src/lib/paste'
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
  it.each([[1440, 900], [700, 900]])('puts six places above the bar on a %i by %i screen', (w, h) => {
    const s = slotsAbove({ x: (w - 400) / 2, y: h - 62, w: 400, h: 48 }, { x: 14, y: 60, w: w - 28, h: h - 72 })
    expect(s.every((r) => r.x >= 13.9 && r.x + r.w <= w - 13.9 && r.y >= 60 && r.y + r.h <= h - 62)).toBe(true)
    expect(s.some((a, i) => s.slice(i + 1).some((b) => overlaps(a, b)))).toBe(false)
  })
  it.each([[600, 240], [20, 60], [1180, 480], [480, 840, 480, 52], [600, 60]])('finds six free places with the picker at %i,%i', (x, y, w = 240, h = 400) => {
    const p = { x, y, w, h }
    const s = slotsAround(p, { x: 12, y: 60, w: 1416, h: 828 })
    expect(s).toHaveLength(6)
    s.forEach((a, i) => {
      expect(overlaps(a, p)).toBe(false)
      expect(s.slice(i + 1).some((b) => overlaps(a, b))).toBe(false)
      expect(a.x >= 12 && a.y >= 60 && a.x + a.w <= 1428.01 && a.y + a.h <= 888.01).toBe(true)
    })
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
    expect(JSON.stringify(articQuery('#E02020', 'poster', 1))).toContain('should')
    expect(JSON.stringify(articQuery('#777777', '', 1))).not.toContain('color.h')
  })
})
