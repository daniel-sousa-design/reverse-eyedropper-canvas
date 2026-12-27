export type SourceId = 'arena' | 'flickr' | 'wikipedia' | 'artic' | 'archive' | 'openverse' | 'pexels' | 'europeana' | 'brandnew'

/** A color and how much of the picture it takes, 0 to 1. */
export type Share = [hex: string, part: number]

/** An image found in a source. Only links are kept, never copies of the image. */
export type Found = {
  id: string
  source: SourceId
  title: string
  credit: string
  pageUrl: string
  thumb: string
  full: string
  w: number
  h: number
  /** The main colors, for a picture that can't be shown. Its card links to it instead, and `thumb` is empty. */
  colors?: Share[]
}

export type Item = {
  id: string
  /** The id in the source, so the same image isn't offered twice. */
  foundId?: string
  /** A link is a card without a picture, for pages and images that can't be shown here. */
  kind: 'image' | 'pin' | 'link'
  x: number
  y: number
  w: number
  h: number
  title: string
  credit: string
  pageUrl: string
  thumb: string
  full: string
  source: SourceId | 'pinterest' | 'link'
  /** The color that was being searched when this was placed. */
  hex?: string
  /** The main colors of a picture that is only linked. */
  colors?: Share[]
}

export type PickerState = {
  hex: string
  /** Tags, ready-made or written by the person. An image needs to fit any one of them. */
  chips: string[]
  /** Keywords. An image needs to fit all of them. */
  words: string[]
  sources: SourceId[] | 'all'
  channels: string[]
}

export type Project = {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  items: Item[]
  picker: PickerState
}

export type Camera = { x: number; y: number; z: number }
export type Rect = { x: number; y: number; w: number; h: number }
