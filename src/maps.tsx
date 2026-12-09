import { useRef } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import { Accessibility, Droplet, MapPin, Waves } from 'lucide-react'
import { colors, statusText } from './model'
import type { Building, FacilityType, Point, Report } from './model'

export function FacilityIcon({ type, size = 19 }: { type: FacilityType; size?: number }) {
  return type === 'water' ? <Droplet size={size} /> : <Accessibility size={size} />
}

export function ReportStatus({ report }: { report: Report }) {
  return <span className={`status status-${report.status}`}><i />{statusText[report.status]}</span>
}

export function ReportCounts({ report }: { report: Report }) {
  return <dl className="report-counts">
    {colors.map(color => <div key={color}><dt><i className={`dot ${color}`} />{statusText[color]}</dt><dd>{report.counts[color]}</dd></div>)}
  </dl>
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><span className="round-icon"><MapPin size={20} /></span><h3>{title}</h3><p>{children}</p></div>
}

const contextOutlines = [
  'M424 204L596 284V304H656V355H418V300Z', 'M418 383H656V600H418Z',
  'M454 640h66v68h-66Z', 'M530 640h50v52h-50Z', 'M586 640h42v52h-42Z',
  'M986 647h142v56H986Z', 'M1240 626h34v82h-34Z',
  'M1238 543H1314V590H1316V622H1278V590H1238Z', 'M1170 543h52v42h-52Z',
  'M1168 480h138v40h-138Z', 'M1165 397h142v50h-142Z', 'M1168 328h138v40h-138Z',
  'M1158 250h150v40h-150Z', 'M1098 153h98v42h-98Z', 'M934 238h76v44h-76Z',
  'M934 187h32v48h-32Z', 'M979 368a31 31 0 1 0 62 0a31 31 0 1 0 -62 0Z',
]

export function CampusMap({ buildings, activate }: { buildings: Building[]; activate: (building: Building) => void }) {
  return <div className="campus-map">
    <svg viewBox="40 62 1315 700" aria-label="Top-down campus building map">
      <g className="context-outlines" aria-hidden="true">{contextOutlines.map(path => <path key={path} d={path} />)}</g>
      {buildings.map(building => <path key={building.id} className="campus-building" d={building.path}
        onClick={() => activate(building)} aria-hidden="true" />)}
    </svg>
    {buildings.map((building, index) => <button key={building.id} className="campus-pin"
      style={{ left: `${(building.pin[0] - 40) / 13.15}%`, top: `${(building.pin[1] - 62) / 7}%` }}
      onClick={() => activate(building)} aria-label={`Open ${building.name}`} title={building.name}>{index + 1}</button>)}
  </div>
}

export type MapMarker = Point & { id: string; label: string; type: FacilityType; status?: Report['status']; active?: boolean; confirmed?: boolean }

type PlanProps = {
  building: Building; image: string | null; markers: MapMarker[]; edit?: boolean; ready?: boolean
  choose: (id: string) => void; move?: (point: Point) => void
}

export function Plan({ building, image, markers, edit = false, ready = true, choose, move }: PlanProps) {
  const surface = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; startX: number; startY: number; moved: boolean } | null>(null)
  const [x, y, width, height] = building.bounds
  const margin = Math.max(width, height) * .13
  const side = Math.max(width, height) + margin * 2
  const box = [x + (width - side) / 2, y + (height - side) / 2, side, side]
  const clamp = (position: number) => Math.max(0, Math.min(1, position))
  const coordinate = (event: PointerEvent<HTMLElement>) => {
    const bounds = surface.current!.getBoundingClientRect()
    move?.({ x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) })
  }
  const pointerDown = (event: PointerEvent<HTMLButtonElement>, marker: MapMarker) => {
    if (!edit || !ready || event.button !== 0) return
    event.preventDefault()
    choose(marker.id)
    drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const pointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    if (current.moved || Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 3) {
      current.moved = true
      coordinate(event)
    }
  }
  return <div className={`plan-panel${edit ? ' editable' : ''}`}>
    <div className="plan-label">{image ? 'Floor plan' : 'Building outline'}</div>
    <div ref={surface} className="plan-surface" aria-label={edit ? 'Facility placement area' : 'Facility map'}
      onPointerUp={event => { if (event.target === event.currentTarget && edit && ready && event.button === 0) coordinate(event) }}>
      {image ? <img draggable={false} alt={`${building.name} floor plan`} src={image} /> :
        <svg viewBox={box.join(' ')} aria-hidden="true"><path d={building.path} /></svg>}
      {markers.map(marker => <button key={marker.id}
        className={`facility-marker status-${marker.status ?? 'none'}${marker.active ? ' active' : ''}${marker.confirmed ? ' confirmed' : ''}`}
        style={{ left: `${100 * marker.x}%`, top: `${100 * marker.y}%` }}
        title={marker.label} aria-label={marker.status ? `${marker.label}, ${statusText[marker.status]}` : marker.label}
        onClick={event => { if (!edit || event.detail === 0) choose(marker.id) }}
        onPointerDown={event => pointerDown(event, marker)} onPointerMove={pointerMove}
        onLostPointerCapture={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
        onKeyDown={event => {
          if (!edit || !marker.active || !ready) return
          const delta: Record<string, [number, number]> = { ArrowLeft: [-.02,0], ArrowRight: [.02,0], ArrowUp: [0,-.02], ArrowDown: [0,.02] }
          const movement = delta[event.key]
          if (!movement) return
          event.preventDefault()
          move?.({ x: clamp(marker.x + movement[0]), y: clamp(marker.y + movement[1]) })
        }}><FacilityIcon type={marker.type} size={17} /></button>)}
    </div>
  </div>
}

export function Brand({ onClick }: { onClick: () => void }) {
  return <button className="brand" onClick={onClick}><span><Waves size={20} /></span>Smart Fella</button>
}
