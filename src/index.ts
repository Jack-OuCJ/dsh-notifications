import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ZodError } from 'zod'
import { HandoffError, preferences, schema, type Storage, type Legacy } from './profile.ts'
import { endpoint } from './settings.ts'

export const name = 'dsh-notifications'
export const inject = ['webServer', 'storageDomain']
// Cordis FiberState is a const enum and cannot be imported by a standalone bundle.
const FIBER_ACTIVE = 2

type Peer = { principal: { kind: string }; signal: AbortSignal }
type Handler = (req: IncomingMessage, res: ServerResponse, peer?: Peer) => Promise<void>
type Host = {
  get(service: 'loader'): { ctx: { baseUrl: string }; entries(): Iterable<{options: { name?: string }; fiber?: { state: number }}> }
  get(service: 'claudeStyleNotifications'): Legacy | undefined
  storageDomain: { open(spec: object): Promise<{ global: Storage; close(): Promise<void> }> }
  webServer: { register(route: { path: string; kind: 'exact'; handler: Handler }): () => void }
  effect(install: () => () => void | Promise<void>): void
}

function send(res: ServerResponse, status: number, value: object) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

/** DSH_HOME may be shared by multiple profiles. Use the root configuration directory, not the plugin's URL. */
export async function apply(ctx: Host) {
  const loader = ctx.get('loader')
  const profileKey = createHash('sha256').update(loader.ctx.baseUrl).digest('hex').slice(0, 20)
  const domain = await ctx.storageDomain.open({
    name: `notifications_${profileKey}`, version: 1, tables: {}, global: { schema, initial: {} },
  })
  const profile = preferences(domain.global)
  ctx.effect(() => async () => { await profile.close(); await domain.close() })
  const handler: Handler = async (req, res, peer) => {
    if (peer?.principal.kind !== 'owner' || peer.signal.aborted) return send(res, 403, { error: 'owner' })
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return send(res, 400, { error: 'request' })
    try {
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 8192) return send(res, 413, { error: 'size' })
      }
      const action = JSON.parse(raw)
      const theme = ctx.get('claudeStyleNotifications')
      if (!theme && Array.from(loader.entries()).some(entry => entry.options?.name === 'dsh-claude-style' && entry.fiber?.state === FIBER_ACTIVE)) {
        return send(res, 409, { error: 'legacy' })
      }
      if (action !== 'connect' && theme && !theme.read().retired) return send(res, 409, { error: 'handoff' })
      const settings = action === 'connect' ? await profile.connect(theme) : await profile.edit(action)
      send(res, 200, { settings, retired: theme !== undefined && theme !== null })
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof ZodError) return send(res, 400, { error: 'request' })
      console.error('[dsh-notifications] preferences unavailable', error)
      send(res, 503, { error: error instanceof HandoffError ? 'handoff' : 'preferences' })
    }
  }
  ctx.effect(() => ctx.webServer.register({ path: endpoint, kind: 'exact', handler }))
}
