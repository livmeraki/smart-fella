import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'

import campus from '../public/campus.json' with { type: 'json' }
export { campus }
export const colors = ['green', 'yellow', 'red']
export const hash = value => createHash('sha256').update(value).digest('hex')
const seoulCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
})
export const seoulDay = date => seoulCalendar.format(date)

export const schema = `
    CREATE TABLE IF NOT EXISTS pins (
      id TEXT PRIMARY KEY, building TEXT NOT NULL, floor INTEGER NOT NULL,
      label TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('restroom','water')),
      x REAL NOT NULL CHECK(x BETWEEN 0 AND 1), y REAL NOT NULL CHECK(y BETWEEN 0 AND 1),
      verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
      demo INTEGER NOT NULL DEFAULT 0 CHECK(demo IN (0,1)),
      state TEXT NOT NULL CHECK(state IN ('draft','published','archived')),
      source TEXT, note TEXT, revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS floor_pins ON pins(building, floor, state);
    CREATE TABLE IF NOT EXISTS plans (
      building TEXT NOT NULL, floor INTEGER NOT NULL, image BLOB NOT NULL,
      mime TEXT NOT NULL, version INTEGER NOT NULL,
      PRIMARY KEY(building, floor)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, facility TEXT NOT NULL REFERENCES pins(id),
      token_hash TEXT NOT NULL, simulator INTEGER NOT NULL DEFAULT 0,
      UNIQUE(facility, simulator)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS votes (
      device TEXT NOT NULL REFERENCES devices(id), vote_id TEXT NOT NULL,
      facility TEXT NOT NULL REFERENCES pins(id), color TEXT NOT NULL CHECK(color IN ('green','yellow','red')),
      received TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY(device, vote_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS daily_votes ON votes(facility, day, color);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS login_limits (client TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL) STRICT;
    INSERT OR IGNORE INTO pins(id,building,floor,label,type,x,y,state,source,note)
      VALUES('oh-3-womens','OH',3,'Women''s restroom','restroom',0.5892857142857143,0.5375,'published',
        '${campus.drawing}','The 2024 drawing places this restroom just right of the central stairs.');
`

export function openStore(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')
  db.exec(schema)
  return db
}

export async function tally(db, facility, date) {
  const day = seoulDay(date)
  const counts = { green: 0, yellow: 0, red: 0 }
  const rows = await db.all('SELECT color, count(*) AS count FROM votes WHERE facility=? AND day=? GROUP BY color', facility, day)
  for (const row of rows) {
    counts[row.color] = row.count
  }
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  const maximum = Math.max(...Object.values(counts))
  const leaders = colors.filter(color => counts[color] === maximum)
  return { day, counts, total, status: total === 0 ? 'none' : leaders.length === 1 ? leaders[0] : 'mixed' }
}

export function localDatabase(sqlite) {
  let queue = Promise.resolve()
  const serialize = action => {
    const result = queue.then(action)
    queue = result.catch(() => {})
    return result
  }
  const connection = {
    get: (sql, ...args) => sqlite.prepare(sql).get(...args),
    all: (sql, ...args) => sqlite.prepare(sql).all(...args),
    run: (sql, ...args) => sqlite.prepare(sql).run(...args),
  }
  return {
    get: (...args) => serialize(() => connection.get(...args)),
    all: (...args) => serialize(() => connection.all(...args)),
    run: (...args) => serialize(() => connection.run(...args)),
    transaction: (action, readOnly = false) => serialize(async () => {
      sqlite.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE')
      try {
        const value = await action(connection)
        sqlite.exec('COMMIT')
        return value
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    }),
  }
}

export function findBuilding(id) {
  const normalized = String(id).toUpperCase()
  return campus.buildings.find(building => building.id === normalized || building.aliases.includes(normalized))
}


