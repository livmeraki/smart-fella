import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, ArrowUpRight, Building2, ChevronRight, Clock3, ExternalLink, Layers3, List, Map, ShieldCheck, X } from 'lucide-react'
import { Brand, CampusMap, Empty, FacilityIcon, Plan, ReportCounts, ReportStatus } from './maps'
import { api, facilityText, floorUrl, verificationText } from './model'
import type { Building, Campus, Floor, Pin } from './model'
import { Staff } from './staff'
import './style.css'

export type Navigate = (href: string) => void
export const buildingLabel = (building: Building) => ['SU', 'WB'].includes(building.id) ? building.name : `${building.id} · ${building.name}`

function ViewSwitch({ map, navigate }: { map: boolean; navigate: Navigate }) {
  return <nav className="switch" aria-label="Campus views">
    <button aria-pressed={!map} onClick={() => navigate('/')}><List size={17}/> List</button>
    <button aria-pressed={map} onClick={() => navigate('/map')}><Map size={17}/> Campus map</button>
  </nav>
}

function CampusHome({ campus, map, navigate }: { campus: Campus; map: boolean; navigate: Navigate }) {
  const open = (building: Building) => navigate(floorUrl(building.id, 1))
  return <>
    <section className="page-intro">
      <p className="eyebrow">Handong Global University</p>
      <h1>{map ? 'Campus map' : 'Find a building'}</h1>
      <p>{map ? 'Select a building to see its floor plan.' : 'Find restrooms, water dispensers, and student odor reports.'}</p>
    </section>
    <ViewSwitch map={map} navigate={navigate} />
    <div className={`home-grid${map ? ' map-first' : ''}`}>
      <section className="building-directory" aria-label="Building directory">
        <div className="section-head"><h2><Building2 size={19}/> Buildings</h2><span>{campus.buildings.length} buildings</span></div>
        <div className="building-list">
          {campus.buildings.map((building, index) => <button className="building-row" key={building.id} onClick={() => open(building)}>
            <span className="building-number">{index + 1}</span>
            <strong>{buildingLabel(building)}</strong>
            <span className="floor-count">{building.floors} floors</span>
            <ChevronRight size={17} />
          </button>)}
        </div>
      </section>
      <section className="map-card" aria-label="Campus map">
        <div className="section-head"><h2><Map size={19}/> Campus overview</h2>{!map && <button className="text-button" onClick={() => navigate('/map')}>Open map <ArrowUpRight size={16}/></button>}</div>
        <CampusMap buildings={campus.buildings} activate={open}/>
        <div className="map-caption"><span><i/> Select a numbered building</span><a href={campus.source} target="_blank" rel="noreferrer">Map source <ExternalLink size={13}/></a></div>
      </section>
    </div>
  </>
}

function PinReport({ pin, close }: { pin: Pin; close: () => void }) {
  return <section className="report-card" aria-label="Facility report">
    <div className="section-head">
      <div className="facility-title"><span className="round-icon"><FacilityIcon type={pin.type}/></span><div><p className="eyebrow">{facilityText[pin.type]}</p><h2>{pin.label}</h2></div></div>
      <button className="icon-button" aria-label="Close facility report" onClick={close}><X size={19}/></button>
    </div>
    <p className="verification">{verificationText(pin)}</p>
    {pin.note && <p className="source-note">{pin.note}{pin.source && <> <a href={pin.source} target="_blank" rel="noreferrer">Source drawing <ExternalLink size={13}/></a></>}</p>}
    <div className="report-heading"><h3>Student odor reports</h3><ReportStatus report={pin.report}/></div>
    <ReportCounts report={pin.report}/>
  </section>
}

function StudentFloor({ building, floor, navigate }: { building: Building; floor: number; navigate: Navigate }) {
  const [data, setData] = useState<Floor>()
  const [error, setError] = useState('')
  const [selected, select] = useState('')
  useEffect(() => {
    let active = true
    const refresh = () => api<Floor>(`/floors/${building.id}/${floor}`).then(value => {
      if (active) { setData(value); setError('') }
    }).catch(error => { if (active) setError(error.message) })
    void refresh()
    const timer = window.setInterval(refresh, 7000)
    window.addEventListener('focus', refresh)
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [building.id, floor])
  const pin = data?.pins.find(item => item.id === selected)

  return <>
    <button className="back-link" onClick={() => navigate('/map')}><ArrowLeft size={17}/> Campus map</button>
    <section className="page-intro floor-intro"><p className="eyebrow">{building.id} / FLOOR {floor}</p><h1>{building.name}</h1><p>Restrooms, water dispensers, and student odor reports.</p></section>
    {error && <p className="notice error" role="alert">{error}</p>}
    <div className="floor-grid">
      <section className="map-card floor-card" aria-label="Floor map">
        <div className="section-head"><h2><Layers3 size={19}/> Floor map</h2></div>
        <div className="plan-grid">
          <Plan building={building} image={data?.plan ?? null}
            markers={data?.pins.map(item => ({ ...item, status: item.report.status, active: selected === item.id })) ?? []}
            choose={select}/>
          <nav className="floor-selector" aria-label="Select floor">
            <span>Floor</span>
            {Array.from({ length: building.floors }, (_, i) => i + 1).reverse().map(number => <button key={number}
              aria-pressed={floor === number} onClick={() => navigate(floorUrl(building.id, number))}>{number}F</button>)}
          </nav>
        </div>
        <div className="map-caption floor-legend"><span><FacilityIcon type="restroom" size={16}/> Restroom</span><span><FacilityIcon type="water" size={16}/> Water dispenser</span></div>
      </section>
      <div className="floor-side">
        {pin && <PinReport pin={pin} close={() => select('')}/>}
        <section className="report-card" aria-label="Facilities on this floor">
          <div className="section-head"><h2>Facilities on {floor}F</h2></div>
          {!data && !error && <p className="muted" role="status">Loading facilities…</p>}
          {data?.pins.length === 0 && <Empty title="No facilities mapped yet">Facilities will appear here once staff publish them.</Empty>}
          {data?.pins.some(item => !!item.report.total) === false && !!data.pins.length && <p className="muted">No odor reports today.</p>}
          {data?.pins.map(item => <button className="facility-row" key={item.id} onClick={() => select(item.id)}>
            <span className="round-icon"><FacilityIcon type={item.type}/></span>
            <span><strong>{item.label}</strong><small>{verificationText(item)}</small><ReportStatus report={item.report}/></span><ChevronRight size={16}/>
          </button>)}
        </section>
      </div>
    </div>
  </>
}

function App() {
  const [url, setUrl] = useState(() => new URL(window.location.href))
  const [campus, setCampus] = useState<Campus>()
  const [error, setError] = useState('')
  const navigate: Navigate = href => {
    if (href === window.location.pathname + window.location.search) return
    window.history.pushState({}, '', href)
    setUrl(new URL(window.location.href))
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const pop = () => setUrl(new URL(window.location.href))
    window.addEventListener('popstate', pop)
    api<Campus>('/campus').then(setCampus).catch(error => setError(error.message))
    return () => window.removeEventListener('popstate', pop)
  }, [])
  const staff = url.pathname.startsWith('/staff')
  const floorView = url.pathname === '/floor'
  const buildingKey = url.searchParams.get('building')?.toUpperCase()
  const building = campus?.buildings.find(item => item.id === buildingKey || item.aliases.includes(buildingKey ?? ''))
  const floor = Number(url.searchParams.get('floor') ?? 1)
  const validFloor = building && Number.isInteger(floor) && floor > 0 && floor <= building.floors
  return <>
    <a className="skip" href="#main-content">Skip to main content</a>
    <header className="site-header"><div className="shell header-content">
      <Brand onClick={() => navigate('/')}/>
      <button className="staff-link" onClick={() => navigate(staff ? '/' : '/staff/editor')}>
        {staff ? <ArrowLeft size={16}/> : <ShieldCheck size={17}/>} {staff ? 'Student view' : 'Staff access'}
      </button>
    </div></header>
    <main id="main-content" className="shell">
      {error && <p className="notice error" role="alert">{error}</p>}
      {!campus && !error && <p role="status">Loading campus…</p>}
      {campus && (staff ? <Staff campus={campus} navigate={navigate} url={url}/> : floorView ?
        (validFloor ? <StudentFloor key={building.id + floor} building={building} floor={floor} navigate={navigate}/> :
          <><h1>Floor not found</h1><button className="primary" onClick={() => navigate('/')}>Back to building list</button></>) :
        <CampusHome campus={campus} navigate={navigate} map={url.pathname === '/map'}/>)}
    </main>
    <footer className="shell footer"><span><Clock3 size={15}/> Today’s tally resets at midnight KST.</span><span>Student odor reports{campus?.demo && ' · Demo mode'}</span></footer>
  </>
}

createRoot(document.getElementById('root')!).render(<App/>)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch(error => {
      console.warn('Smart Fella could not register its offline page.', error)
    })
  })
}
