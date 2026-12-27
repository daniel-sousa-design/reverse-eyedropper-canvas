import { ArrowUpRight } from 'lucide-react'
import { LINK_SIZE, linkSite } from '../lib/paste'
import { sourceName } from '../lib/sources'
import type { Share } from '../lib/types'

type Props = { title: string; pageUrl: string; source: string; colors?: Share[]; w: number; h: number }

/** Stands in for a picture that can only be seen on its own site. */
export function LinkCard({ title, pageUrl, source, colors, w, h }: Props) {
  return (
    <div className="link-card" style={{ width: LINK_SIZE.w, height: (h * LINK_SIZE.w) / w, transform: `scale(${w / LINK_SIZE.w})` }}>
      <strong>{title}</strong>
      <span>{source === 'link' ? linkSite(pageUrl) : sourceName(source)} <ArrowUpRight size={13} /></span>
      <Colors list={colors} />
    </div>
  )
}

/** The main colors that were measured in the picture. */
export const Colors = ({ list }: { list?: Share[] }) => (list?.length ? <i className="measured">{list.map(([hex, part]) => <b key={hex} style={{ background: hex, flexGrow: part }} />)}</i> : null)
