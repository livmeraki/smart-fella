import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { campus, colors, findBuilding, hash, seoulDay, tally } from './store.mjs'

const sessionAge = 12 * 60 * 60 * 1000
const defaultImageLimit = 5 * 1024 * 1024
const pinQuery = "SELECT * FROM pins WHERE building=? AND floor=? AND state!='archived' ORDER BY label,id"
const planQuery = 'SELECT version FROM plans WHERE building=? AND floor=?'
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const equal = (value, digest) => timingSafeEqual(Buffer.from(hash(value)), Buffer.from(digest))
const point = ({ x, y }) => typeof x === 'number' && typeof y === 'number' && x >= 0 && x <= 1 && y >= 0 && y <= 1

async function json(req, imageLimit = 0) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Use application/json.')
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > Math.ceil(imageLimit / 3) * 4 + 128 * 1024) fail(413, 'Request is too large.')
    chunks.push(chunk)
  }
  let value
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { fail(400, 'Invalid JSON.') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'Expected an object.')
  return value
}

function location(building, floor) {
  const item = findBuilding(building)
  const number = Number(floor)
  if (!item || !Number.isInteger(number) || number < 1 || number > item.floors) fail(404, 'Floor not found.')
  return [item.id, number]
}

function floorPlan(payload, imageLimit) {
  const mime = typeof payload.mime === 'string' && payload.mime
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime) || typeof payload.image !== 'string') {
    fail(400, 'Choose a PNG, JPEG, or WebP floor plan.')
  }
  const image = Buffer.from(payload.image, 'base64')
  const valid = {
    'image/png': image.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      image.subarray(12, 16).toString() === 'IHDR' && image.length >= 45 &&
      image.subarray(-8, -4).toString() === 'IEND',
    'image/jpeg': image.length > 16 && image.subarray(0, 3).toString('hex') === 'ffd8ff' &&
      image.subarray(-2).toString('hex') === 'ffd9',
    'image/webp': image.length >= 20 && image.subarray(0, 4).toString() === 'RIFF' &&
      image.subarray(8, 12).toString() === 'WEBP' && image.readUInt32LE(4) === image.length - 8,
  }
  if (!valid[mime] || image.length > imageLimit) fail(400, `Upload a valid floor-plan image under ${imageLimit / 1024 / 1024} MB.`)
  return [image, mime]
}

export function createApi(db, { password, demo = false, secureCookie = false, clock = () => new Date(), imageLimit = defaultImageLimit }) {
  const passwordHash = password ? hash(password) : null
  const cookieName = 'smart_fella_staff'
  const cookie = (token, age) => `${cookieName}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${age}${secureCookie ? '; Secure' : ''}`
  const currentSession = async (req, now) => {
    const token = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    if (!token) return null
    const digest = hash(token)
    return await db.get('SELECT 1 FROM sessions WHERE token_hash=? AND expires>?', digest, now.getTime()) ? digest : null
  }
  const readPin = (connection, id) => connection.get('SELECT * FROM pins WHERE id=?', id)
  const published = async (connection, id) => {
    const pin = await readPin(connection, id)
    if (!pin || pin.state !== 'published' || (!demo && pin.demo)) fail(404, 'Published facility not found.')
    return pin
  }
  const withTally = async (connection, pin, now) => ({ ...pin, report: await tally(connection, pin.id, now) })
  const withTallies = async (connection, pins, now) => {
    const results = []
    for (const pin of pins) results.push(await withTally(connection, pin, now))
    return results
  }
  const ensureSimulator = async (connection, pin) => {
    if (!demo || !pin.demo) fail(403, 'Simulator votes require a demo facility.')
    const id = 'sim-' + pin.id
    await connection.run('INSERT OR IGNORE INTO devices(id,facility,token_hash,simulator) VALUES(?,?,?,1)',
      id, pin.id, hash(randomBytes(32)))
    return { id, facility: pin.id }
  }
  const recordVote = async (connection, device, payload, now) => {
    const { voteId, color } = payload
    if (typeof voteId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(voteId) || !colors.includes(color)) {
      fail(400, 'Provide a unique voteId and a green, yellow, or red color.')
    }
    const prior = await connection.get('SELECT color FROM votes WHERE device=? AND vote_id=?', device.id, voteId)
    if (prior && prior.color !== color) fail(409, 'This vote ID already has a different color.')
    if (!prior) {
      await published(connection, device.facility)
      await connection.run('INSERT INTO votes(device,vote_id,facility,color,received,day) VALUES(?,?,?,?,?,?)',
        device.id, voteId, device.facility, color, now.toISOString(), seoulDay(now))
    }
    return { duplicate: Boolean(prior), facilityId: device.facility, report: await tally(connection, device.facility, now) }
  }

  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const { pathname: path } = url
    if (!path.startsWith('/api/')) return false
    const method = req.method
    const now = clock()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
      return true
    }
    try {
      if (method !== 'GET' && req.headers.origin) {
        let origin
        try { origin = new URL(req.headers.origin) } catch { fail(403, 'Origin is not allowed.') }
        if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== req.headers.host) fail(403, 'Origin is not allowed.')
      }
      if (method === 'GET' && path === '/api/campus') return send(200, { ...campus, demo, imageLimit })
      if (method === 'GET' && path === '/api/staff/session') {
        return send(200, { signedIn: Boolean(await currentSession(req, now)), demo })
      }
      if (method === 'POST' && path === '/api/staff/session') {
        const { password: supplied } = await json(req)
        const client = hash(req.socket.remoteAddress ?? '')
        const instant = now.getTime()
        const permitted = passwordHash && typeof supplied === 'string' && supplied.length <= 512 && equal(supplied, passwordHash)
        const current = await currentSession(req, now)
        const token = randomBytes(32).toString('base64url')
        const status = await db.transaction(async tx => {
          await tx.run('DELETE FROM login_limits WHERE expires<=?', instant)
          const previous = await tx.get('SELECT attempts FROM login_limits WHERE client=?', client)
          if (previous?.attempts >= 8) return 429
          if (!permitted) {
            await tx.run(`INSERT INTO login_limits VALUES(?,1,?) ON CONFLICT(client)
              DO UPDATE SET attempts=attempts+1`, client, instant + 60_000)
            return 401
          }
          await tx.run('DELETE FROM login_limits WHERE client=?', client)
          await tx.run('DELETE FROM sessions WHERE expires<=? OR token_hash=?', instant, current)
          await tx.run('INSERT INTO sessions VALUES(?,?)', hash(token), instant + sessionAge)
          return 200
        })
        if (status === 429) fail(status, 'Too many attempts. Try again in a minute.')
        if (status === 401) fail(status, 'Staff password is incorrect.')
        res.setHeader('Set-Cookie', cookie(token, sessionAge / 1000))
        return send(200, { signedIn: true, demo })
      }
      const staffOnly = path.startsWith('/api/staff/')
      const session = staffOnly ? await currentSession(req, now) : null
      if (staffOnly && !session) fail(401, 'Staff sign-in required.')
      if (method === 'DELETE' && path === '/api/staff/session') {
        await db.run('DELETE FROM sessions WHERE token_hash=?', session)
        res.setHeader('Set-Cookie', cookie('', 0))
        return send(200, { signedIn: false })
      }

      const floorRoute = path.match(/^\/api\/(?:staff\/)?floors\/([\w-]+)\/(\d+)(\/plan)?$/)
      if (floorRoute) {
        const place = location(floorRoute[1], floorRoute[2])
        if (method === 'GET' && floorRoute[3]) {
          const plan = await db.get('SELECT image,mime FROM plans WHERE building=? AND floor=?', ...place)
          if (!plan) fail(404, 'Floor plan not found.')
          res.writeHead(200, { 'Content-Type': plan.mime })
          res.end(plan.image)
          return true
        }
        if (method === 'GET') {
          const data = await db.transaction(async tx => {
            const { version = 0 } = await tx.get(planQuery, ...place) ?? {}
            const pins = (await tx.all(pinQuery, ...place)).filter(pin => (demo || !pin.demo) && (staffOnly || pin.state === 'published'))
            return {
              version, day: seoulDay(now),
              plan: version ? `/api/floors/${place.join('/')}/plan?v=${version}` : null,
              pins: await withTallies(tx, pins, now),
            }
          }, true)
          return send(200, data)
        }
        if (method === 'PUT' && staffOnly && floorRoute[3]) {
          const payload = await json(req, imageLimit)
          if (payload.verified !== true || !Array.isArray(payload.reviews)) fail(400, 'Verify the plan and review every pin.')
          const image = floorPlan(payload, imageLimit)
          const version = await db.transaction(async tx => {
            const current = (await tx.get(planQuery, ...place))?.version ?? 0
            if (current !== payload.version) fail(409, 'The floor plan has changed. Reload and review it again.')
            const pins = (await tx.all(pinQuery, ...place)).filter(pin => demo || !pin.demo)
            const reviews = new Map(payload.reviews.filter(review => review && typeof review === 'object').map(review => [review.id, review]))
            if (reviews.size !== pins.length || payload.reviews.length !== pins.length ||
                pins.some(pin => !reviews.has(pin.id) || reviews.get(pin.id).revision !== pin.revision ||
                  reviews.get(pin.id).confirmed !== true || !point(reviews.get(pin.id)))) {
              fail(409, 'Review and confirm every current pin on the new floor plan.')
            }
            for (const pin of pins) {
              const { x, y } = reviews.get(pin.id)
              await tx.run('UPDATE pins SET x=?,y=?,revision=revision+1 WHERE id=?', x, y, pin.id)
            }
            await tx.run(`INSERT INTO plans(building,floor,image,mime,version) VALUES(?,?,?,?,?)
              ON CONFLICT(building,floor) DO UPDATE SET image=excluded.image,mime=excluded.mime,version=excluded.version`,
              ...place, ...image, current + 1)
            return current + 1
          })
          return send(200, { version })
        }
      }

      const pinRoute = path.match(/^\/api\/staff\/pins(?:\/([\w-]+))?$/)
      if (pinRoute && ((method === 'POST' && !pinRoute[1]) || (method === 'PUT' && pinRoute[1]))) {
        const payload = await json(req)
        const id = pinRoute[1] ?? randomUUID()
        const updated = await db.transaction(async tx => {
          const old = pinRoute[1] ? await readPin(tx, id) : null
          if (pinRoute[1] && (!old || old.state === 'archived' || (!demo && old.demo))) fail(404, 'Editable facility not found.')
          if (old && old.revision !== payload.revision) fail(409, 'The facility changed. Reload it before saving.')
          if (old && payload.state === 'archived') {
            await tx.run("UPDATE pins SET state='archived',revision=revision+1 WHERE id=?", id)
            return { id, state: 'archived' }
          }
          const place = location(payload.building, payload.floor)
          const planVersion = (await tx.get(planQuery, ...place))?.version ?? 0
          if (payload.planVersion !== planVersion) fail(409, 'The floor plan changed. Reload it before saving.')
          if (old && (old.building !== place[0] || old.floor !== place[1])) fail(400, 'Create a new pin on a different floor.')
          const { type, state, x, y } = payload
          const label = typeof payload.label === 'string' ? payload.label.trim() : ''
          if (!label || label.length > 100 || !['restroom','water'].includes(type) ||
              !['draft','published'].includes(state) || !point(payload)) fail(400, 'Enter a label, facility type, and pin position.')
          const isDemo = old ? old.demo : Number(demo && payload.demo === true)
          const verified = Number(!isDemo && payload.verified === true)
          if (old) {
            await tx.run('UPDATE pins SET label=?,type=?,x=?,y=?,verified=?,state=?,revision=revision+1 WHERE id=?',
              label, type, x, y, verified, state, id)
          } else {
            await tx.run('INSERT INTO pins(id,building,floor,label,type,x,y,verified,demo,state) VALUES(?,?,?,?,?,?,?,?,?,?)',
              id, ...place, label, type, x, y, verified, isDemo, state)
          }
          return withTally(tx, await readPin(tx, id), now)
        })
        return send(pinRoute[1] ? 200 : 201, updated)
      }
      if (method === 'GET' && path === '/api/staff/simulator') {
        const pins = demo ? await db.transaction(async tx => withTallies(tx,
          await tx.all("SELECT * FROM pins WHERE demo=1 AND state='published' ORDER BY label"), now), true) : []
        return send(200, { pins })
      }
      if (method === 'POST' && path === '/api/staff/devices') {
        const { facilityId } = await json(req)
        if (typeof facilityId !== 'string') fail(400, 'Provide a facilityId.')
        const deviceId = randomUUID()
        const token = randomBytes(32).toString('base64url')
        await db.transaction(async tx => {
          await published(tx, facilityId)
          if (await tx.get('SELECT 1 FROM devices WHERE facility=? AND simulator=0', facilityId)) {
            fail(409, 'This facility already has a physical device.')
          }
          await tx.run('INSERT INTO devices(id,facility,token_hash) VALUES(?,?,?)', deviceId, facilityId, hash(token))
        })
        return send(201, { deviceId, token, facilityId })
      }
      if (method === 'POST' && path === '/api/devices/votes') {
        const payload = await json(req)
        const simulator = typeof payload.simulatorFacilityId === 'string'
        if (simulator && !await currentSession(req, now)) fail(401, 'Staff sign-in required.')
        let device
        if (!simulator) {
          const token = req.headers.authorization?.match(/^Bearer ([\w-]{1,128})$/)?.[1]
          device = token && typeof payload.deviceId === 'string' && await db.get('SELECT * FROM devices WHERE id=? AND simulator=0', payload.deviceId)
          if (!device || !equal(token, device.token_hash)) fail(401, 'Device authentication failed.')
        }
        const result = await db.transaction(async tx => {
          const source = simulator ? await ensureSimulator(tx, await published(tx, payload.simulatorFacilityId)) : device
          return recordVote(tx, source, payload, now)
        })
        return send(result.duplicate ? 200 : 201, result)
      }
      return send(404, { error: 'API route not found.' })
    } catch (error) {
      if (!error.status) console.error(error)
      return send(error.status ?? 500, { error: error.status ? error.message : 'Something went wrong.' })
    }
  }
}

