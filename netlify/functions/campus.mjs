import { createApi } from '../../server/api.mjs'
import { tursoDatabase } from '../../server/turso.mjs'

export const config = { path: '/api/*' }

export function createHandler(api) {
  return async (request, context) => {
    const url = new URL(request.url)
    const headers = Object.fromEntries(request.headers)
    headers.host = url.host
    let body
    let status
    const responseHeaders = new Headers()
    const handled = await api({
      url: url.pathname + url.search,
      method: request.method,
      headers,
      socket: { remoteAddress: context?.ip },
      async *[Symbol.asyncIterator]() {
        if (request.body) for await (const chunk of request.body) yield Buffer.from(chunk)
      },
    }, {
      setHeader(name, value) { responseHeaders.set(name, value) },
      writeHead(code, fields) {
        status = code
        for (const [name, value] of Object.entries(fields)) responseHeaders.set(name, value)
      },
      end(value) { body = value },
    })
    return handled ? new Response(body, { status, headers: responseHeaders }) : new Response(null, { status: 404 })
  }
}

let deployedHandler
async function ready() {
  const { TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: token, SMART_FELLA_STAFF_PASSWORD: password,
    SMART_FELLA_DEMO } = process.env
  if (!url || !token) throw new Error('Configure TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.')
  const demo = SMART_FELLA_DEMO === '1'
  if (demo && !password) throw new Error('Set a private staff password for hosted demo mode.')
  const db = tursoDatabase({ url, token })
  await db.initialize()
  return createHandler(createApi(db, { password, demo, secureCookie: true, imageLimit: 2 * 1024 * 1024 }))
}

export default async function handler(request, context) {
  try {
    deployedHandler ??= ready().catch(error => {
      deployedHandler = undefined
      throw error
    })
    return await (await deployedHandler)(request, context)
  } catch (error) {
    console.error('Smart Fella function unavailable:', error.message)
    return Response.json({ error: 'Smart Fella’s hosted API is unavailable. Check the deployment configuration.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
