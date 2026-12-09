import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowUpRight, CircuitBoard, ImagePlus, Layers3, LockKeyhole, Plus, ShieldCheck } from 'lucide-react'
import { api, colors, facilityText, floorUrl, statusText } from './model'
import type { Building, Campus, Color, FacilityType, Floor, Pin, Point, Report } from './model'
import { Empty, FacilityIcon, Plan, ReportCounts, ReportStatus } from './maps'
import type { MapMarker } from './maps'
import type { Navigate } from './main'

type Session = { signedIn: boolean; demo: boolean }
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.'
type Editable = { id?: string; label: string; type: FacilityType; position: Point | null; demo: boolean; verified: boolean; revision?: number }
type Review = Point & { id: string; revision: number; confirmed: boolean }
type Upload = { url: string; mime: string; verified: boolean; reviews: Review[] }

function Editor({ campus, building, floor, navigate }: { campus: Campus; building: Building; floor: number; navigate: Navigate }) {
  const [data, setData] = useState<Floor>()
  const [draft, setDraft] = useState<Editable | null>(null)
  const [upload, setUpload] = useState<Upload | null>(null)
  const [reviewId, setReviewId] = useState('')
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const path = `/staff/floors/${building.id}/${floor}`
  const current = data?.pins.find(pin => pin.id === draft?.id)
  const updateDraft = (values: Partial<Editable>) => setDraft(existing => existing && ({ ...existing, ...values }))
  useEffect(() => {
    let active = true
    api<Floor>(path).then(value => { if (active) setData(value) }).catch(error => { if (active) setError(message(error)) })
    return () => { active = false }
  }, [path])

  const selectPin = (id: string) => {
    if (upload) { setReviewId(id); return }
    const pin = data?.pins.find(pin => pin.id === id)
    if (!pin) return
    setArchiving(false)
    setDraft({ id, label: pin.label, type: pin.type, position: { x: pin.x, y: pin.y }, demo: !!pin.demo, verified: !!pin.verified, revision: pin.revision })
  }
  const startPin = () => {
    setArchiving(false)
    setDraft({ label: '', type: 'restroom', position: null, demo: campus.demo, verified: false })
    setFeedback('')
  }
  const positionPin = (position: Point) => {
    if (upload) {
      setUpload({ ...upload, reviews: upload.reviews.map(review => review.id === reviewId ? { ...review, ...position, confirmed: false } : review) })
    } else {
      setDraft(existing => existing ? { ...existing, position } :
        { label: '', type: 'restroom', position, demo: campus.demo, verified: false })
    }
  }
  const run = async (task: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    setFeedback('')
    try { await task() } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  const save = (state: 'draft' | 'published' | 'archived') => {
    if (!data || !draft) return
    void run(async () => {
      const { id, label, type, position, demo, verified, revision } = draft
      const saved = await api<Pin>(id ? `/staff/pins/${id}` : '/staff/pins', id ? 'PUT' : 'POST',
        { label, type, ...position, demo, verified, revision, state, building: building.id, floor, planVersion: data.version })
      setData({ ...data, pins: state === 'archived' ? data.pins.filter(pin => pin.id !== saved.id) :
        [...data.pins.filter(pin => pin.id !== saved.id), saved].sort((a,b) => a.label.localeCompare(b.label)) })
      setDraft(null)
      setArchiving(false)
      setFeedback({ draft: 'Draft saved.', published: 'Facility published.', archived: 'Facility archived.' }[state])
    })
  }
  const selectFile = (file: File) => {
    if (!data) return
    if (file.size > campus.imageLimit || !['image/png','image/jpeg','image/webp'].includes(file.type)) {
      setError(`Choose a PNG, JPEG, or WebP image under ${campus.imageLimit / 1024 / 1024} MB.`)
      return
    }
    void run(async () => {
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('The file could not be read.'))
        reader.onload = () => resolve(String(reader.result))
        reader.readAsDataURL(file)
      })
      const preview = new Image()
      preview.src = url
      await preview.decode()
      setUpload({ url, mime: file.type, verified: false,
        reviews: data.pins.map(({ id, x, y, revision }) => ({ id, x, y, revision, confirmed: false })) })
      setReviewId(data.pins[0]?.id ?? '')
    })
  }
  const publishPlan = () => {
    if (!upload || !data) return
    void run(async () => {
      await api(path + '/plan', 'PUT', { version: data.version, image: upload.url.split(',')[1],
        mime: upload.mime, verified: upload.verified, reviews: upload.reviews })
      setData(await api<Floor>(path))
      setUpload(null)
      setDraft(null)
      setFeedback('Floor plan published with reviewed pin positions.')
    })
  }
  const markers: MapMarker[] = (data?.pins ?? []).map(pin => {
    if (upload) return { ...pin, ...upload.reviews.find(item => item.id === pin.id), active: reviewId === pin.id }
    if (draft?.id === pin.id) return { ...pin, ...draft.position, type: draft.type, label: draft.label || pin.label, active: true }
    return pin
  })
  if (!upload && draft?.position && !draft.id) markers.push({ id: 'new', label: draft.label || 'New facility pin', type: draft.type, ...draft.position, active: true })

  return <>
    <div className="location-controls">
      <label>Building<select value={building.id} onChange={event => navigate(floorUrl(event.target.value, 1, true))}>
        {campus.buildings.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Floor<select value={floor} onChange={event => navigate(floorUrl(building.id, Number(event.target.value), true))}>
        {Array.from({ length: building.floors }, (_, i) => i + 1).map(number => <option key={number} value={number}>{number}F</option>)}
      </select></label>
      <a className="secondary preview-link" href={floorUrl(building.id, floor)} target="_blank" rel="noreferrer">Student floor <ArrowUpRight size={17}/></a>
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {feedback && <p className="notice success" role="status">{feedback}</p>}
    <div className="floor-grid staff-grid">
      <section className="map-card floor-card">
        <div className="section-head"><h2><Layers3 size={19}/> {upload ? 'Review new floor plan' : 'Facility placement'}</h2></div>
        <Plan building={building} image={upload?.url ?? data?.plan ?? null} markers={markers}
          edit ready={!!data && !busy && (!upload || !!reviewId)} choose={selectPin} move={positionPin}/>
        <p className="placement-guide">Tap the map to position a pin. Drag it or use the arrow keys to adjust it.</p>
        <div className="editor-tools">
          {!upload && <button className="secondary" disabled={!data || busy} onClick={startPin}><Plus size={17}/> Add facility</button>}
          {!upload && <label className={`secondary file-button${!data || busy ? ' disabled' : ''}`}><ImagePlus size={17}/> {data?.plan ? 'Replace floor plan' : 'Upload floor plan'}
            <input aria-label={data?.plan ? 'Replace floor plan' : 'Upload floor plan'} disabled={!data || busy} type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) selectFile(file)
            }}/></label>}
        </div>
      </section>
      <div className="floor-side">
        {upload ? <section className="report-card">
          <h2>Review pin positions</h2>
          <p className="muted">Select each pin, check its position on the new image, then confirm it.</p>
          {upload.reviews.map(review => <div className="review-row" key={review.id}>
            <button className={`secondary${review.id === reviewId ? ' chosen' : ''}`} onClick={() => setReviewId(review.id)}>{data?.pins.find(pin => pin.id === review.id)?.label}</button>
            <label className="check"><input type="checkbox" checked={review.confirmed} onChange={event => {
              const confirmed = event.target.checked
              setUpload({ ...upload, reviews: upload.reviews.map(item => item.id === review.id ? { ...item, confirmed } : item) })
              setReviewId(review.id)
            }}/> Position confirmed</label>
          </div>)}
          <label className="check"><input type="checkbox" checked={upload.verified} onChange={event => setUpload({ ...upload, verified: event.target.checked })}/> This floor-plan image has been verified</label>
          <div className="actions"><button className="primary" disabled={busy || !upload.verified || upload.reviews.some(review => !review.confirmed)} onClick={publishPlan}>Publish floor plan</button>
            <button className="secondary" disabled={busy} onClick={() => setUpload(null)}>Cancel</button></div>
        </section> : draft && <section className="report-card">
          <h2>{draft.id ? 'Edit facility' : 'New facility'}</h2>
          <div className="form">
            <label>Facility label<input maxLength={100} value={draft.label} onChange={event => updateDraft({ label: event.target.value })} placeholder="e.g. Demo water dispenser"/></label>
            <label>Facility type<select value={draft.type} onChange={event => updateDraft({ type: event.target.value as FacilityType })}>
              {Object.entries(facilityText).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select></label>
            <p className="muted" role="status">{draft.position ? `Pin position · ${Math.round(draft.position.x * 100)}% across, ${Math.round(draft.position.y * 100)}% down` : 'Tap the map to place the pin.'}</p>
            {!!draft.position && <div className="coordinate-fields">
              <label>Across (%)<input type="number" min="0" max="100" step="1" value={Math.round(draft.position.x * 100)} onChange={event => updateDraft({ position: { ...draft.position!, x: Math.max(0, Math.min(100, Number(event.target.value))) / 100 } })}/></label>
              <label>Down (%)<input type="number" min="0" max="100" step="1" value={Math.round(draft.position.y * 100)} onChange={event => updateDraft({ position: { ...draft.position!, y: Math.max(0, Math.min(100, Number(event.target.value))) / 100 } })}/></label>
            </div>}
            {campus.demo && <label className="check"><input type="checkbox" checked={draft.demo} disabled={!!draft.id} onChange={event => updateDraft({ demo: event.target.checked, verified: false })}/> Demo facility</label>}
            {!draft.demo && <label className="check"><input type="checkbox" checked={draft.verified} onChange={event => updateDraft({ verified: event.target.checked })}/> Location verified on site</label>}
            <div className="actions">
              <button className="primary" disabled={busy || !draft.position || !draft.label.trim()} onClick={() => save('published')}>{current?.state === 'published' ? 'Publish changes' : 'Publish facility'}</button>
              {current?.state !== 'published' && <button className="secondary" disabled={busy || !draft.position || !draft.label.trim()} onClick={() => save('draft')}>Save draft</button>}
              <button className="text-button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
            </div>
            {draft.id && (archiving ? <div className="actions">
              <button className="danger" disabled={busy} onClick={() => save('archived')}>Confirm archive</button>
              <button className="text-button" onClick={() => setArchiving(false)}>Keep facility</button>
            </div> : <button className="danger" onClick={() => setArchiving(true)}>Archive facility</button>)}
          </div>
        </section>}
        {!upload && <section className="report-card">
          <div className="section-head"><h2>Facilities on {floor}F</h2></div>
          {data?.pins.length === 0 && <Empty title="No facilities mapped yet">Add a restroom or water dispenser to this floor.</Empty>}
          {data?.pins.map(pin => <button className="facility-row" key={pin.id} onClick={() => selectPin(pin.id)}>
            <span className="round-icon"><FacilityIcon type={pin.type}/></span><span><strong>{pin.label}</strong>
              <small>{pin.state === 'draft' ? 'Draft' : 'Published'}{pin.demo ? ' · Demo' : ''}</small></span>
          </button>)}
        </section>}
      </div>
    </div>
  </>
}

function Simulator({ demo }: { demo: boolean }) {
  const [pins, setPins] = useState<Pin[]>([])
  const [selected, select] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<{ voteId: string; color: Color; simulatorFacilityId: string }>()
  useEffect(() => {
    let active = true
    const refresh = () => api<{ pins: Pin[] }>('/staff/simulator').then(result => {
      if (active) setPins(result.pins)
    }).catch(error => { if (active) setError(message(error)) })
    void refresh()
    const timer = window.setInterval(refresh, 7000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])
  const pin = pins.find(item => item.id === selected) ?? pins[0]
  const vote = async (color: Color, previous?: typeof retry) => {
    if (!pin || busy) return
    setBusy(true)
    setError('')
    const payload = previous ?? { voteId: crypto.randomUUID(), color, simulatorFacilityId: pin.id }
    try {
      const { report } = await api<{ report: Report }>('/devices/votes', 'POST', payload)
      setPins(items => items.map(item => item.id === payload.simulatorFacilityId ? { ...item, report } : item))
      setRetry(undefined)
    } catch (error) {
      setError(message(error))
      setRetry(payload)
    } finally { setBusy(false) }
  }
  return <section className="simulator report-card">
    <div className="facility-title"><span className="round-icon"><CircuitBoard size={22}/></span><div><h2>Fart Smella simulator</h2><p className="muted">Test the three-button device with a demo facility.</p></div></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {pin ? <>
      <label>Demo facility<select value={pin.id} onChange={event => { select(event.target.value); setRetry(undefined) }}>
        {pins.map(item => <option key={item.id} value={item.id}>{item.label} ({item.building} {item.floor}F)</option>)}
      </select></label>
      <div className="device-buttons">{colors.map(color => <button key={color} className={`device-button ${color}`} disabled={busy}
        aria-label={`${color}: ${statusText[color]}`} onClick={() => void vote(color)}><i/><span>{statusText[color]}</span></button>)}</div>
      {retry && <button className="secondary" disabled={busy} onClick={() => void vote(retry.color, retry)}>Retry previous vote</button>}
      <div className="report-heading" aria-live="polite"><h3>Student odor reports</h3><ReportStatus report={pin.report}/></div>
      <ReportCounts report={pin.report}/>
      <p className="muted">{pin.report.day} · Korea time</p>
    </> : <Empty title={demo ? 'No demo facilities published' : 'Demo mode is off'}>{demo ? 'Publish a facility marked as Demo to start testing.' : 'Start the app in demo mode to submit simulator votes.'}</Empty>}
  </section>
}

export function Staff({ campus, navigate, url }: { campus: Campus; navigate: Navigate; url: URL }) {
  const [session, setSession] = useState<Session>()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api<Session>('/staff/session').then(setSession).catch(error => { setError(message(error)); setSession({ signedIn: false, demo: campus.demo }) })
  }, [campus.demo])
  const signIn = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try { setSession(await api<Session>('/staff/session', 'POST', { password })); setPassword('') }
    catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  const simulator = url.pathname === '/staff/simulator'
  const building = campus.buildings.find(item => item.id === url.searchParams.get('building')) ?? campus.buildings[0]
  const requested = Number(url.searchParams.get('floor') ?? 1)
  const floor = Number.isInteger(requested) && requested >= 1 && requested <= building.floors ? requested : 1
  if (!session) return <p role="status">Checking staff access…</p>
  if (!session.signedIn) return <section className="report-card login">
    <span className="round-icon"><LockKeyhole size={23}/></span>
    <section className="page-intro"><p className="eyebrow">Handong Global University</p><h1>Staff sign-in</h1><p>Manage floor plans, facility pins, and the device simulator.</p></section>
    {error && <p className="notice error" role="alert">{error}</p>}
    <form className="form" onSubmit={signIn}><label>Staff password<input type="password" autoComplete="current-password" required maxLength={512} value={password} onChange={event => setPassword(event.target.value)}/></label>
      <button className="primary" disabled={busy} type="submit">Sign in</button></form>
    {session.demo && <p className="muted login-demo">Demo mode · Use the password configured in the README.</p>}
  </section>
  return <>
    <section className="page-intro staff-intro"><div><p className="eyebrow"><ShieldCheck size={16}/> Staff workspace</p><h1>{simulator ? 'Device simulator' : 'Facility editor'}</h1>
      <p>{simulator ? 'Check how device votes appear on the student map.' : 'Map restrooms and water dispensers across campus.'}</p></div>
      <button className="secondary" onClick={async () => {
        try { await api('/staff/session', 'DELETE'); setSession({ ...session, signedIn: false }); setError('') }
        catch (error) { setError(message(error)) }
      }}>Sign out</button></section>
    {error && <p className="notice error" role="alert">{error}</p>}
    <nav className="switch" aria-label="Staff tools">
      <button aria-pressed={!simulator} onClick={() => navigate(floorUrl(building.id, floor, true))}><Layers3 size={17}/> Facility editor</button>
      <button aria-pressed={simulator} onClick={() => navigate(`/staff/simulator?building=${building.id}&floor=${floor}`)}><CircuitBoard size={17}/> Simulator</button>
    </nav>
    {simulator ? <Simulator demo={campus.demo}/> : <Editor key={building.id + floor} campus={campus} building={building} floor={floor} navigate={navigate}/>}
  </>
}
