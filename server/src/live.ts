import type { WebSocket } from 'ws'

/** Live-update messages pushed over the WebSocket. Clients refetch or patch local state. */
export type LiveMessage =
  | { type: 'member.updated'; member: unknown }
  | { type: 'members.changed' } // someone joined, left, or changed role: refetch /v1/members
  | { type: 'event.created'; event: unknown }
  | { type: 'trip.updated'; trip: unknown } // a trip started or ended
  | { type: 'places.changed' } // refetch /v1/places
  | { type: 'settings.changed' } // refetch /v1/settings

/** In-memory fan-out to connected sockets, per circle. One server process only (see docs). */
export class Hub {
  private sockets = new Map<WebSocket, string>()

  add(ws: WebSocket, circleId: string) {
    this.sockets.set(ws, circleId)
    ws.on('close', () => this.sockets.delete(ws))
  }

  broadcast(circleId: string, msg: LiveMessage) {
    const data = JSON.stringify(msg)
    for (const [ws, id] of this.sockets) if (id === circleId && ws.readyState === ws.OPEN) ws.send(data)
  }

  /** Drop sockets that missed the last ping, then ping the rest. */
  heartbeat() {
    for (const ws of this.sockets.keys()) {
      const s = ws as WebSocket & { alive?: boolean }
      if (s.alive === false) ws.terminate()
      else {
        s.alive = false
        ws.ping()
      }
    }
  }
}
