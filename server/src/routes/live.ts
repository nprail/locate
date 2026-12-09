import type { FastifyInstance } from 'fastify'
import { authenticateToken } from '../auth.js'

/**
 * WebSocket for live updates. The first message must authenticate:
 *   {"type":"auth","token":"hl_..."}
 * (Tokens never go in the URL, where proxies would log them.) After that the server
 * pushes messages described in docs/API.md. Clients send nothing else.
 */
export default async function liveRoutes(app: FastifyInstance) {
  const { db, hub } = app.ctx

  app.get('/v1/live', { websocket: true }, (ws) => {
    const timer = setTimeout(() => ws.close(4401, 'auth timeout'), 5000)
    ws.once('message', async (raw) => {
      clearTimeout(timer)
      try {
        const msg = JSON.parse(raw.toString())
        const auth =
          msg.type === 'auth' && typeof msg.token === 'string' ? await authenticateToken(db, msg.token) : null
        if (!auth) return ws.close(4401, 'unauthorized')
        hub.add(ws, auth.circle_id)
        ws.on('pong', () => ((ws as any).alive = true))
        ws.send(JSON.stringify({ type: 'ready' }))
      } catch {
        ws.close(4400, 'bad message')
      }
    })
    ws.on('close', () => clearTimeout(timer))
  })
}
