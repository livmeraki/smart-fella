import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createApi } from '../server/api.mjs'
import { tursoDatabase } from '../server/turso.mjs'
import { config, createHandler } from '../netlify/functions/campus.mjs'

function protocolServer() {
  const sqlite = new DatabaseSync(':memory:')
  let active = null
  let sequence = 0
  const encode = value => {
    if (value === null) return { type: 'null' }
    if (typeof value === 'number') return Number.isInteger(value) ? { type: 'integer', value: String(value) } : { type: 'float', value }
    if (value instanceof Uint8Array) return { type: 'blob', base64: Buffer.from(value).toString('base64').replace(/=+$/, '') }
    return { type: 'text', value }
  }
  const decode = field => {
    if (field.type === 'blob') return Buffer.from(field.base64, 'base64')
    if (field.type === 'integer') return Number(field.value)
    if (field.type === 'null') return null
    return field.value
  }
  return {
    close: () => sqlite.close(),
    fetch: async (url, init) => {
      assert.equal(url.pathname, '/v2/pipeline')
      assert.equal(init.headers.Authorization, 'Bearer testing')
      assert.equal(init.redirect, 'error')
      const { baton, requests } = JSON.parse(init.body)
      assert.equal(baton, active)
      assert.equal(url.hostname, active ? 'primary.turso.io' : 'test.turso.io')
      const results = requests.map(item => {
        if (item.type === 'close') {
          if (sqlite.isTransaction) sqlite.exec('ROLLBACK')
          active = null
          return { type: 'ok', response: { type: 'close' } }
        }
        const { sql, args } = item.stmt
        try {
          const statement = sqlite.prepare(sql)
          const columns = statement.columns().map(({ name }) => ({ name }))
          const rows = columns.length ? statement.all(...args.map(decode)).map(row => columns.map(column => encode(row[column.name]))) : []
          if (!columns.length) statement.run(...args.map(decode))
          active = String(++sequence)
          return { type: 'ok', response: { type: 'execute', result: { cols: columns, rows } } }
        } catch (error) {
          return { type: 'error', error: { code: error.code } }
        }
      })
      return Response.json({ baton: active, base_url: active ? 'https://primary.turso.io' : null, results })
    },
  }
}

test('Netlify function and Turso transport preserve pin, image, session, and vote state across handler starts', async t => {
  assert.equal(config.path, '/api/*')
  const protocol = protocolServer()
  t.after(protocol.close)
  const database = () => tursoDatabase({ url: 'libsql://test.turso.io', token: 'testing', fetcher: protocol.fetch })
  let db = database()
  await db.initialize()
  let now = '2026-12-09T14:59:59.999Z'
  let handler = createHandler(createApi(db, { password: 'staff-test', demo: true, secureCookie: true,
    imageLimit: 2 * 1024 * 1024, clock: () => new Date(now) }))
  let cookie
  const load = (path, { method = 'GET', body, staff, token } = {}) =>
    handler(new Request('https://smart-fella.example/api' + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json', Origin: 'https://smart-fella.example' } : {}),
        ...(staff ? { Cookie: cookie } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), { ip: '203.0.113.1' })

  const campus = await (await load('/campus')).json()
  assert.equal(campus.imageLimit, 2 * 1024 * 1024)
  const login = await load('/staff/session', { method: 'POST', body: { password: 'staff-test' } })
  assert.equal(login.status, 200)
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=43200; Secure/)
  cookie = login.headers.get('set-cookie').split(';')[0]
  const facility = { label: 'Hosted demo water dispenser', building: 'OH', floor: 3, type: 'water', demo: true,
    planVersion: 0, state: 'published', x: .18, y: .72 }
  const saved = await load('/staff/pins', { method: 'POST', body: facility, staff: true })
  assert.equal(saved.status, 201)
  const { id } = await saved.json()
  const pinRead = () => load('/floors/OH/3').then(response => response.json())
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a18sAAAAASUVORK5CYII='
  const reviews = (await pinRead()).pins.map(pin => ({ ...pin, x: .6, confirmed: true }))
  const plan = input => load('/staff/floors/OH/3/plan', { method: 'PUT', staff: true, body: {
    image, mime: 'image/png', reviews: input, verified: true, version: 0,
  } })
  assert.equal((await plan(reviews.slice(1))).status, 409)
  assert.equal((await plan(reviews)).status, 200)

  const vote = (voteId, color) => load('/devices/votes', { method: 'POST', staff: true,
    body: { simulatorFacilityId: id, voteId, color } })
  assert.equal((await vote('red-1', 'red')).status, 201)
  assert.equal((await vote('green-1', 'green')).status, 201)
  const replay = await (await vote('red-1', 'red')).json()
  assert.equal(replay.duplicate, true)
  assert.equal(replay.report.status, 'mixed')

  db = database()
  await db.initialize()
  handler = createHandler(createApi(db, { password: 'staff-test', demo: true, secureCookie: true, clock: () => new Date(now) }))
  assert.equal((await (await load('/staff/session', { staff: true })).json()).signedIn, true)
  const floor = await pinRead()
  assert.equal(floor.pins.find(pin => pin.id === id).x, .6)
  assert.deepEqual(floor.pins.find(pin => pin.id === id).report, replay.report)
  const uploaded = await handler(new Request('https://smart-fella.example' + floor.plan))
  assert.equal(uploaded.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await uploaded.arrayBuffer()), Buffer.from(image, 'base64'))
  now = '2026-12-09T15:00:00.000Z'
  assert.equal((await pinRead()).pins.find(pin => pin.id === id).report.status, 'none')
  assert.equal((await vote('red-1', 'red')).status, 200)
})

test('install manifest has matching app icons and the worker excludes API navigation', () => {
  const read = path => readFileSync(new URL('../public/' + path, import.meta.url))
  const manifest = JSON.parse(read('manifest.webmanifest'))
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  for (const icon of manifest.icons) {
    const bytes = read(icon.src.slice(1))
    assert.equal(bytes.subarray(0,8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20), icon.sizes)
  }
  assert.match(read('service-worker.js').toString(), /pathname\.startsWith\('\/api\/'\)/)
})
