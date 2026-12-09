import { schema } from './store.mjs'

const close = { type: 'close' }
function encode(value) {
  if (value === null) return { type: 'null' }
  if (typeof value === 'string') return { type: 'text', value }
  if (typeof value === 'number' && Number.isSafeInteger(value)) return { type: 'integer', value: String(value) }
  if (typeof value === 'number' && Number.isFinite(value)) return { type: 'float', value }
  if (value instanceof Uint8Array) return { type: 'blob', base64: Buffer.from(value).toString('base64').replace(/=+$/, '') }
  throw new TypeError('Unsupported database parameter')
}
function decode(field) {
  switch (field.type) {
    case 'null': return null
    case 'integer': {
      const value = Number(field.value)
      if (!Number.isSafeInteger(value)) throw new RangeError('Database integer exceeds the application range')
      return value
    }
    case 'float':
    case 'text': return field.value
    case 'blob': return Buffer.from(field.base64, 'base64')
    default: throw new TypeError('Unsupported database result')
  }
}
const statement = (sql, args = []) => ({ type: 'execute', stmt: { sql, args: args.map(encode) } })

export function tursoDatabase({ url, token, fetcher = fetch }) {
  const origin = new URL(url.replace(/^libsql:/, 'https:'))
  if (origin.protocol !== 'https:' || !origin.hostname.endsWith('.turso.io') || origin.username || origin.password) {
    throw new Error('TURSO_DATABASE_URL must identify a Turso database over HTTPS.')
  }
  if (!token) throw new Error('TURSO_AUTH_TOKEN is required.')

  const openStream = () => {
    let server = origin
    let baton = null
    const pipeline = async requests => {
      const response = await fetcher(new URL('/v2/pipeline', server), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ baton, requests }),
      })
      if (!response.ok) throw new Error(`Database request failed (HTTP ${response.status}).`)
      const result = await response.json()
      baton = result.baton
      if (result.base_url) {
        const next = new URL(result.base_url)
        if (next.protocol !== 'https:' || !next.hostname.endsWith('.turso.io') || next.username || next.password) {
          throw new Error('Database returned an invalid stream endpoint.')
        }
        server = next
      }
      if (!Array.isArray(result.results) || result.results.length !== requests.length) throw new Error('Database returned an incomplete pipeline.')
      return result.results.map(item => {
        if (item.type !== 'ok') {
          const code = item.error?.code ?? 'UNKNOWN'
          const busy = /^SQLITE_(BUSY|LOCKED)/.test(code)
          if (busy) throw Object.assign(new Error('Database is busy. Please retry.'), { status: 503 })
          throw new Error(`Database statement failed (${code}).`)
        }
        return item.response.result
      })
    }
    return { pipeline, active: () => Boolean(baton) }
  }

  const connection = (stream, standalone = false) => {
    const execute = async (sql, args) => {
      const requests = [statement(sql, args)]
      if (standalone) requests.push(close)
      const [result] = await stream.pipeline(requests)
      return result
    }
    const all = async (sql, ...args) => {
      const { cols, rows } = await execute(sql, args)
      return rows.map(row => Object.fromEntries(cols.map(({ name }, index) => [name, decode(row[index])])))
    }
    return {
      all,
      get: async (...args) => (await all(...args))[0],
      run: (sql, ...args) => execute(sql, args),
    }
  }
  const transact = async (action, readOnly = false) => {
    const stream = openStream()
    try {
      await stream.pipeline(readOnly ? [statement('BEGIN')] : [statement('PRAGMA foreign_keys = ON'), statement('BEGIN IMMEDIATE')])
      const result = await action(connection(stream), stream)
      await stream.pipeline([statement('COMMIT'), close])
      return result
    } catch (error) {
      if (stream.active()) await stream.pipeline([close]).catch(() => {})
      throw error
    }
  }
  return {
    get: (...args) => connection(openStream(), true).get(...args),
    all: (...args) => connection(openStream(), true).all(...args),
    run: (...args) => connection(openStream(), true).run(...args),
    transaction: transact,
    initialize: () => transact((_, stream) =>
      stream.pipeline(schema.split(';').map(sql => sql.trim()).filter(Boolean).map(sql => statement(sql)))),
  }
}
