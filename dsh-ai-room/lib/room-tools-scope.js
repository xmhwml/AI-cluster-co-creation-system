/**
 * Per-agent room tool visibility.
 *
 * Room tools (room_manage / room_peer_files) used to be registered globally, so every
 * model turn in every conversation carried their full JSON schemas even when the
 * conversation was not in a room. This scope registers them on the agent's own context
 * only while its Session belongs to a room. Registering on agent.ctx also means the
 * registrations unwind when the agent is disposed.
 *
 * @module ai-room/room-tools-scope
 */

export class RoomToolScope {
  constructor({ hub, tools, log }) {
    this.hub = hub
    this.tools = tools || []
    this.log = log
    /** agent → disposers returned by agent.ctx.tools.register(). */
    this.registered = new Map()
  }

  shouldOffer(agent) {
    if (!agent || !agent.id) return false
    try {
      return Boolean(this.hub.roomOfSession(agent.id))
    } catch {
      return false
    }
  }

  sync(agent) {
    if (!agent || !agent.id) return false
    const should = this.shouldOffer(agent)
    const current = this.registered.get(agent)
    if (should && !current) {
      const register = agent.ctx && agent.ctx.tools && agent.ctx.tools.register
      if (typeof register !== 'function') {
        this.log?.warn?.('ai-room: agent has no scoped tools registry; room tools not added')
        return false
      }
      const disposers = []
      try {
        for (const tool of this.tools) disposers.push(agent.ctx.tools.register(tool))
      } catch (error) {
        for (const dispose of disposers) { try { dispose() } catch { /* best effort */ } }
        this.log?.warn?.('ai-room: room tool registration failed', error?.message || error)
        return false
      }
      this.registered.set(agent, disposers)
      return true
    }
    if (!should && current) {
      this.registered.delete(agent)
      for (const dispose of current) { try { dispose() } catch { /* best effort */ } }
      return true
    }
    return false
  }

  syncAll(agents) {
    for (const agent of agents || []) this.sync(agent)
  }

  forget(agent) {
    const current = this.registered.get(agent)
    if (!current) return
    this.registered.delete(agent)
    for (const dispose of current) { try { dispose() } catch { /* best effort */ } }
  }

  disposeAll() {
    const entries = [...this.registered.values()]
    this.registered.clear()
    for (const disposers of entries) for (const dispose of disposers) { try { dispose() } catch { /* best effort */ } }
  }
}
