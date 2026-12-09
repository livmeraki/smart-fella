import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApi } from '../server/api.mjs'
import { localDatabase, openStore } from '../server/store.mjs'

let db, server, socketPath, clock, directory, file, staff
async function request(path, { method = 'GET', body, cookie, token, origin } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { Host: 'localhost', ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(origin ? { Origin: origin } : {}) }
    const outgoing = httpRequest({ socketPath, path: '/api' + path, method, headers, agent: false }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('error', reject)
      response.on('end', () => {
        try {
          const bytes = Buffer.concat(chunks)
          const json = response.headers['content-type']?.includes('application/json')
          resolve({ status: response.statusCode, data: json ? JSON.parse(bytes) : bytes,
            cookie: response.headers['set-cookie']?.[0].split(';')[0] })
        } catch (error) { reject(error) }
      })
    })
    outgoing.on('error', reject)
    outgoing.end(body ? JSON.stringify(body) : undefined)
  })
}
async function start() {
  db = openStore(file)
  server = createServer(createApi(localDatabase(db), { demo: true, password: 'test-password', clock: () => new Date(clock) }))
  socketPath = process.platform === 'win32' ? String.raw`\\.\pipe\smart-fella-${randomUUID()}` : join(directory, 'test.sock')
  server.listen(socketPath)
  await once(server, 'listening')
}
async function stop() {
  const closed = once(server, 'close')
  server.close()
  await closed
  db.close()
}
async function signIn() {
  const response = await request('/staff/session', { method: 'POST', body: { password: 'test-password' } })
  assert.equal(response.status, 200)
  return response.cookie
}
const pinPayload = { label: 'Demo water dispenser', building: 'OH', floor: 3, type: 'water', x: .18, y: .72,
  demo: true, planVersion: 0, state: 'published' }
const publicFloor = (building = 'OH', floor = 3) => request(`/floors/${building}/${floor}`)
const savePin = (body = pinPayload, id) => request('/staff/pins' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body, cookie: staff })
const cast = (body, token, cookie) => request('/devices/votes', { method: 'POST', body, token, cookie })

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'smart-fella-'))
  file = join(directory, 'test.sqlite')
  clock = '2026-12-09T14:59:59.900Z'
  await start()
  staff = await signIn()
})
afterEach(async () => {
  if (server?.listening) await stop()
  rmSync(directory, { force: true, recursive: true })
})

test('nine buildings, 31 valid floors, canonical Nehemiah alias, and one approximate source pin', async () => {
  const { data } = await request('/campus')
  assert.equal(data.buildings.length, 9)
  assert.equal(data.buildings.reduce((sum,b) => sum + b.floors, 0), 31)
  for (const building of data.buildings) {
    for (let floor = 1; floor <= building.floors; floor++) {
      const result = await publicFloor(building.id, floor)
      assert.equal(result.status, 200)
      assert.equal(result.data.pins.length, building.id === 'OH' && floor === 3 ? 1 : 0)
    }
    assert.equal((await publicFloor(building.id, building.floors + 1)).status, 404)
  }
  assert.deepEqual((await publicFloor('NMH', 4)).data, (await publicFloor('NHM', 4)).data)
  const [pin] = (await publicFloor()).data.pins
  assert.equal(pin.label, "Women's restroom")
  assert.equal(pin.verified, 0)
  assert.equal(pin.source, data.drawing)
  assert.equal(pin.report.total, 0)
  assert.equal((await publicFloor()).data.plan, null)
})

test('staff authentication, drafts, persistent coordinates, editing, archive and floor isolation', async () => {
  assert.equal((await request('/staff/pins', { method: 'POST', body: pinPayload })).status, 401)
  assert.equal((await request('/staff/simulator')).status, 401)
  assert.equal((await request('/staff/pins', { method: 'POST', body: pinPayload, cookie: staff, origin: 'https://other.example' })).status, 403)
  assert.equal((await request('/staff/session', { method: 'POST', body: { password: 'wrong' } })).status, 401)
  const created = await savePin({ ...pinPayload, state: 'draft' })
  assert.equal(created.status, 201)
  const id = created.data.id
  assert.equal((await publicFloor()).data.pins.length, 1)
  const staffFloor = await request('/staff/floors/OH/3', { cookie: staff })
  assert.equal(staffFloor.data.pins.find(pin => pin.id === id).state, 'draft')
  const published = await savePin({ ...pinPayload, revision: created.data.revision }, id)
  assert.equal(published.status, 200)
  await stop()
  await start()
  assert.equal((await request('/staff/session', { cookie: staff })).data.signedIn, true)
  const persisted = (await publicFloor()).data.pins.find(pin => pin.id === id)
  assert.deepEqual([persisted.x, persisted.y], [.18, .72])
  assert.equal((await publicFloor('OH', 2)).data.pins.length, 0)
  assert.equal((await publicFloor('HDH', 3)).data.pins.length, 0)
  assert.equal((await savePin({ ...pinPayload, x: .5, revision: 0 }, id)).status, 409)
  const moved = await savePin({ ...pinPayload, x: .5, y: .3, revision: persisted.revision }, id)
  assert.deepEqual([moved.data.x, moved.data.y], [.5, .3])
  assert.equal((await savePin({ state: 'archived', revision: moved.data.revision }, id)).status, 200)
  assert.equal((await publicFloor()).data.pins.length, 1)
  assert.equal((await request('/staff/session', { method: 'DELETE', cookie: staff })).status, 200)
  assert.equal((await request('/staff/floors/OH/3', { cookie: staff })).status, 401)
})

test('shared device endpoint, red vote, tie, retry, facility isolation, and Seoul midnight rollover', async () => {
  const { data: pin } = await savePin()
  const { data: other } = await savePin({ ...pinPayload, floor: 2 })
  const simulate = { simulatorFacilityId: pin.id, voteId: 'sim-red', color: 'red' }
  assert.equal((await cast(simulate)).status, 401)
  const red = await cast(simulate, undefined, staff)
  assert.equal(red.status, 201)
  assert.equal(red.data.report.status, 'red')
  assert.deepEqual(red.data.report.counts, { green: 0, yellow: 0, red: 1 })
  const retry = await cast(simulate, undefined, staff)
  assert.equal(retry.status, 200)
  assert.equal(retry.data.duplicate, true)
  assert.deepEqual(retry.data.report, red.data.report)
  const simulator = await request('/staff/simulator', { cookie: staff })
  assert.deepEqual(simulator.data.pins.find(item => item.id === pin.id).report, red.data.report)
  assert.deepEqual((await publicFloor()).data.pins.find(item => item.id === pin.id).report, red.data.report)
  assert.equal((await publicFloor('OH', 2)).data.pins.find(item => item.id === other.id).report.total, 0)
  const provision = await request('/staff/devices', { method: 'POST', cookie: staff, body: { facilityId: pin.id } })
  assert.equal(provision.status, 201)
  const { deviceId, token } = provision.data
  const physical = { deviceId, voteId: 'physical-green', color: 'green', facilityId: other.id }
  assert.equal((await cast(physical, 'wrong-token')).status, 401)
  const tie = await cast(physical, token)
  assert.equal(tie.data.facilityId, pin.id)
  assert.equal(tie.data.report.status, 'mixed')
  assert.deepEqual(tie.data.report.counts, { green: 1, yellow: 0, red: 1 })
  assert.equal((await cast({ ...physical, color: 'yellow' }, token)).status, 409)
  assert.equal((await cast(physical, token)).data.duplicate, true)
  clock = '2026-12-09T15:00:00.000Z'
  const rollover = (await publicFloor()).data.pins.find(item => item.id === pin.id).report
  assert.deepEqual(rollover, { day: '2026-12-10', counts: { green: 0, yellow: 0, red: 0 }, total: 0, status: 'none' })
  assert.deepEqual((await cast(simulate, undefined, staff)).data.report, rollover)
  assert.equal((await cast({ ...physical, voteId: 'new-day' }, token)).data.report.status, 'green')
  assert.equal(db.prepare("SELECT count(*) AS total FROM votes WHERE day='2026-12-09'").get().total, 2)
})

test('verified plan upload and replacement require every current pin to be reviewed atomically', async () => {
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a18sAAAAASUVORK5CYII='
  const upload = body => request('/staff/floors/OH/3/plan', { method: 'PUT', body: { image, mime: 'image/png', verified: true, ...body }, cookie: staff })
  const { data: floor } = await publicFloor()
  const [seed] = floor.pins
  assert.equal((await upload({ version: 0, reviews: [] })).status, 409)
  assert.equal((await publicFloor()).data.plan, null)
  const review = { id: seed.id, revision: seed.revision, x: .6, y: .7, confirmed: true }
  assert.equal((await upload({ version: 0, reviews: [review], verified: false })).status, 400)
  assert.equal((await upload({ version: 0, reviews: [review] })).status, 200)
  const result = (await publicFloor()).data
  assert.equal(result.version, 1)
  assert.deepEqual([result.pins[0].x, result.pins[0].y], [.6,.7])
  assert.deepEqual((await request('/floors/OH/3/plan')).data, Buffer.from(image, 'base64'))
  assert.equal((await upload({ version: 1, reviews: [review] })).status, 409)
  assert.equal((await savePin()).status, 409)
  const second = { ...review, revision: result.pins[0].revision, x: .25, y: .25 }
  assert.equal((await upload({ version: 1, reviews: [second] })).data.version, 2)
  assert.equal((await publicFloor()).data.pins[0].x, .25)
})
