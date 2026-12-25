import type { Tone } from './settings.ts'
import { browserOutput } from './delivery/browser.ts'

type Source<T> = { getSnapshot(): T; subscribe(listener: () => void): () => void }
type Row = { displayTitle: string; running: boolean; origin?: string }
type Status = { running?: boolean; pendingInteraction?: { key: string; kind: string; review?: readonly unknown[]; getSnapshot?(): {state?: string}; questions?: readonly {question: string}[]; reason?: string; toolName?: string } }
type RecordFrame = { event: { type: string; data: {
  turn?: number; interrupted?: boolean; reason?: { kind: string; error?: { message?: string } }
  message?: { content?: { type: string; text?: string }[] }
} } }

function preview(text: string) {
  const plain = text.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, ' ')
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, '$1').replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\*\*|__|~~|`/g, '').replace(/\s+/g, ' ').trim()
  const chars = Array.from(plain)
  return chars.length > 150 ? chars.slice(0, 149).join('') + '…' : plain
}

function reply(records: RecordFrame[]) {
  let turn: number | undefined
  for (let i = records.length - 1; i >= 0; i--) {
    const { type, data } = records[i].event
    if (type === 'turn/start' || type === 'user/message') break
    if (type === 'turn/end') {
      if (turn !== undefined) break
      if (data.reason?.kind === 'error') return preview(data.reason.error?.message ?? '')
      if (data.reason?.kind !== 'completed') break
      turn = data.turn
    } else if (type === 'assistant/message') {
      if (turn === undefined || data.turn !== turn || data.interrupted) break
      const blocks = data.message?.content ?? []
      if (blocks.some(b => b.type === 'tool-call')) break
      return preview(blocks.filter(b => b.type === 'text').map(b => b.text).join(' '))
    }
  }
  return ''
}
type Sound = 'off' | 'low' | 'medium' | 'high'
type Kind = 'finished' | 'approval' | 'answer' | 'other'
type ReadHistory = (request: {address: {kind: 'session'; sessionId: string}; maxMessages: number}, signal: AbortSignal) =>
  Promise<{ok: false} | {ok: true; value: {records: RecordFrame[]}}>

export interface DeliveryContext {
  sessions: {
    list: Source<{ ids: readonly string[]; byId: Readonly<Record<string, Row>>; phase: string }>
    refresh(): Promise<void>
  }
  remote: { session: {
    list(request: object): Promise<{ok: false} | {ok: true; value: { items: readonly {sessionId: string; running?: boolean}[] }}>
    events?: ReadHistory
    page?: ReadHistory
  } }
  uiSession: { sessionStatus: Source<ReadonlyMap<string, Status>> }
  uiWorkspace: { openSession(id: string): void }
  get(name: 'connection'): { generation: Source<{ id: number } | undefined> }
}

export interface DeliveryStore {
  get(): Record<Kind, boolean> & { system: boolean; sound: Sound; tone: Tone; background: boolean }
  muteCheck(id: string): () => boolean | undefined
  subscribe(listener: () => void): () => void
  error(message: string, retry?: () => void): void
  zh(): boolean
}

const labels = {
  zh: { finished: '运行结束', approval: '等待授权', answer: '等待回答', other: '等待处理' },
  en: { finished: 'Run ended', approval: 'Waiting for approval', answer: 'Waiting for an answer', other: 'Action needed' },
}

type Cue = { muted: () => boolean | undefined; id: string; kind: Kind; key?: string; system: boolean; sound: boolean; body?: string; pending?: Promise<void> }

function notice(cues: Cue[], rows: Readonly<Record<string, Row>>, zh: boolean) {
  const text = labels[zh ? 'zh' : 'en']
  const titleOf = (id: string) => rows[id]?.displayTitle || 'DSH'
  const { id, kind } = cues[0]
  if (cues.length === 1) return { id, title: titleOf(id), body: cues[0].body || text[kind] }
  const title = zh ? `${cues.length} 个会话` : `${cues.length} sessions`
  const body = cues.slice(0, 3).map(cue => titleOf(cue.id) + (zh ? '：' : ': ') + (cue.body || text[cue.kind])).join('\n')
  return { id, title, body }
}

export function startDelivery(ctx: DeliveryContext, store: DeliveryStore) {
  const { list } = ctx.sessions
  const status = ctx.uiSession.sessionStatus
  const output = browserOutput(ctx, store)
  const batch = new Map<string, Cue>()
  let timer: ReturnType<typeof setTimeout> | undefined

  // Only remove channels while waiting: unmuting or enabling a channel never
  // replays an old event. An unknown owner stays queued until the store updates.
  function eligible() {
    const prefs = store.get()
    const ready: Cue[] = []
    for (const [id, cue] of batch) {
      cue.system &&= output.canNotify()
      cue.sound &&= prefs.sound !== 'off'
      if (cue.kind === 'answer' && status.getSnapshot().get(id)?.pendingInteraction?.getSnapshot?.().state === 'continued') {
        batch.delete(id)
        continue
      }
      const muted = cue.muted()
      if (!prefs[cue.kind] || (!cue.system && !cue.sound) || muted) batch.delete(id)
      else if (muted === false) ready.push(cue)
    }
    return ready
  }

  async function flush() {
    timer = undefined
    const ready = eligible()
    const pending = ready.map(cue => cue.pending).filter(Boolean)
    if (pending.length) await Promise.all(pending)
    const cues = eligible().filter(cue => ready.includes(cue)).sort((a, b) => Number(a.kind === 'finished') - Number(b.kind === 'finished'))
    for (const cue of cues) batch.delete(cue.id)
    const visible = cues.filter(cue => cue.system)
    if (visible.length) {
      const { id, title, body } = notice(visible, list.getSnapshot().byId, store.zh())
      output.notify(id, title, body)
    }
    const audible = cues.find(cue => cue.sound)
    if (audible) output.play(audible.kind !== 'finished')
  }

  function queue(id: string, kind: Kind, key?: string) {
    const muted = store.muteCheck(id)
    if (!store.get()[kind] || muted() || (kind === 'finished' && batch.has(id))) return
    const cue: Cue = { muted, id, kind, key, system: output.canNotify(), sound: store.get().sound !== 'off' }
    batch.set(id, cue)
    if (cue.system && kind === 'finished' && muted() === false) {
      const session = ctx.remote.session
      // Only older hosts need page. A denied or failed read must not trigger a second request.
      const readHistory = session.events ?? session.page
      if (readHistory) {
        cue.pending = readHistory.call(session, { address: { kind: 'session', sessionId: id }, maxMessages: 1 }, AbortSignal.timeout(800))
          .then(result => { if (result.ok) cue.body = reply(result.value.records) }).catch(() => {})
      }
    } else if (kind === 'approval' || kind === 'answer') {
      const request = status.getSnapshot().get(id)?.pendingInteraction
      const detail = kind === 'approval' ? request?.reason || request?.toolName : request?.questions?.[0]?.question
      if (detail) cue.body = preview(detail)
    }
    timer ??= setTimeout(flush, 200)
  }

  const { generation } = ctx.get('connection')
  let active = generation.getSnapshot() !== undefined
  let disposed = false
  let running: Set<string> | undefined
  // DSH can hide and re-publish the same card or mask it with a higher-priority
  // request. Keep keys while the session is present, not just while visible.
  const seen = new Map<string, Set<string>>()
  function read() {
    const { ids, byId, phase } = list.getSnapshot()
    if (!active || phase !== 'ready') return
    const live = status.getSnapshot()
    const next = new Set<string>()
    for (const [id, cue] of batch) {
      const obsolete = cue.kind === 'finished' ? !byId[id] : cue.key !== live.get(id)?.pendingInteraction?.key
      if (obsolete) batch.delete(id)
    }
    for (const id of ids) {
      const row = byId[id]
      if (row.origin === 'subagent' || row.origin === 'side') continue
      if (live.get(id)?.running ?? row.running) next.add(id)
      else if (running?.has(id)) queue(id, 'finished')
    }
    for (const id of seen.keys()) {
      if (!byId[id] && !live.get(id)?.pendingInteraction) seen.delete(id)
    }
    for (const [id, { pendingInteraction: request }] of live) {
      if (!request || request.review !== undefined || seen.get(id)?.has(request.key)) continue
      const keys = seen.get(id) ?? new Set<string>()
      seen.set(id, keys.add(request.key))
      if (!running) continue // Initial or reconnected baseline.
      const kind = request.kind === 'approval' ? 'approval' : request.kind === 'question' ? 'answer' : 'other'
      queue(id, kind, request.key)
    }
    running = next
  }

  function reset() {
    active = false
    // Pending projections can be restored after the new catalog baseline.
    running = undefined
    clearTimeout(timer)
    timer = undefined
    batch.clear()
  }
  let syncFailed = false
  let syncVersion = 0
  function reconnect() {
    const attempt = ++syncVersion
    reset()
    const current = generation.getSnapshot()
    if (!current) return
    // `phase` stays ready and refresh() resolves even on a remote failure.
    // Confirm the replacement baseline through the public, result-bearing RPC.
    void Promise.all([ctx.sessions.refresh(), ctx.remote.session.list({})]).then(([, result]) => {
      if (disposed || syncVersion !== attempt || generation.getSnapshot()?.id !== current.id) return
      if (!result.ok) throw new Error('Session list unavailable')
      const baseline = new Set(result.value.items.filter(row => row.running).map(row => row.sessionId))
      active = true
      read()
      for (const id of running ?? []) if (!baseline.has(id)) running?.delete(id)
      if (syncFailed) store.error('')
      syncFailed = false
    }).catch(() => {
      if (!disposed && syncVersion === attempt && generation.getSnapshot()?.id === current.id) {
        syncFailed = true
        store.error(store.zh() ? '会话列表同步失败，请重试。' : 'Session sync failed. Please retry.', reconnect)
      }
    })
  }
  const offGeneration = generation.subscribe(reconnect)
  const offStore = store.subscribe(() => {
    if (eligible().length) timer ??= setTimeout(flush, 200)
  })
  const offList = list.subscribe(read)
  const offStatus = status.subscribe(read)
  read()
  function stop() {
    disposed = true
    reset()
    offGeneration()
    offStore()
    offList()
    offStatus()
    output.dispose()
  }
  return Object.assign(stop, { previewTone: output.previewTone })
}
