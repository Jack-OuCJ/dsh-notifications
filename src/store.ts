import { en, zh } from './copy.ts'
import { startDelivery, type DeliveryContext } from './delivery.ts'
import { ownership, pendingMute, type Workspace, type Workspaces } from './ownership.ts'
import { defaults, endpoint, type Change, type Section, type Settings } from './settings.ts'

type Observable<T> = { getSnapshot(): T; subscribe(fn: () => void): () => void }
export type Context = DeliveryContext & {
  modules: {entries: {state: Observable<{syncing: boolean}>}; manifest: {modules: readonly {id: string; rev: string}[]}}
  locale: Observable<{active: string}>
  workspaces: {list: Observable<Workspaces>}
  uiWorkspace: {
    sectionForWorkspace?(workspace: Workspace): Section
    dockUnreadFilters?: {
      register(filter: { excludes(id: string): boolean; subscribe(changed: () => void): () => void }): () => void
    }
  }
  get(name: 'claudeStyleNotifications'): {retire(): void} | undefined
}

function permission() {
  return typeof Notification === 'function' ? Notification.permission : 'unsupported'
}

export function createStore(ctx: Context) {
  let settings: Settings = { ...defaults, section: [], workspace: [], session: [] }
  let ready = false
  let busy = false
  let previewFailed = false
  let problem = ''
  let syncProblem = ''
  let stop: ReturnType<typeof startDelivery> | undefined
  const controller = new AbortController()
  const listeners = new Set<() => void>()
  const isZh = () => ctx.locale.getSnapshot().active === 'zh'
  const copy = () => isZh() ? zh : en
  function snapshot() {
    const rules = ownership(settings, ctx.sessions.list.getSnapshot(), ctx.workspaces.list.getSnapshot(), ctx.uiWorkspace.sectionForWorkspace)
    return { settings, ready, busy, previewFailed, problem: syncProblem || problem, permission: permission(), text: copy(), ...rules }
  }
  let state = snapshot()
  function publish() {
    state = snapshot()
    for (const listener of listeners) listener()
  }
  let retrySync: (() => void) | undefined
  function error(message: string, retry?: () => void) {
    if (retry || !message) {
      retrySync = retry
      syncProblem = message
    } else problem = message
    publish()
  }
  const subscribe = (fn: () => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }
  const delivery = {
    get: () => settings, subscribe, error, zh: isZh,
    muteCheck(id: string) {
      const check = pendingMute(id, settings)
      return () => check(settings, ctx.modules.entries.state.getSnapshot().syncing ? undefined : state.sources)
    },
  }
  function stopDelivery() {
    retrySync = undefined
    syncProblem = ''
    stop?.()
    stop = undefined
  }
  let version = 0
  async function request(change: Change | 'connect') {
    previewFailed = false
    const attempt = ++version
    const previous = settings
    if (change === 'connect') {
      stopDelivery()
      ready = false
    } else if ('scope' in change) {
      // A mute takes effect before the network round trip, including for already buffered cues.
      if (change.muted) settings = { ...settings, [change.scope]: [...settings[change.scope], change.id] }
    } else if (Object.values(change).some(value => value === false || value === 'off')) {
      settings = { ...settings, ...change }
    }
    busy = true
    if (!retrySync) problem = ''
    publish()
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change), signal: controller.signal,
      })
      const result = await response.json()
      if (controller.signal.aborted || attempt !== version) return
      if (!response.ok || !result.settings) throw new Error(result.error)
      if (result.retired) ctx.get('claudeStyleNotifications')?.retire()
      settings = { ...defaults, ...result.settings }
      ready = true
      busy = false
      publish()
      stop ??= startDelivery(ctx, delivery)
    } catch (cause) {
      if (controller.signal.aborted || attempt !== version) return
      settings = previous
      busy = ready = false
      stopDelivery()
      const reason = cause instanceof Error ? cause.message : ''
      error(reason === 'legacy' ? copy().legacy : reason === 'handoff' ? copy().handoff : copy().failed)
    }
  }
  async function previewTone() {
    if (!stop || busy) return
    const attempt = version
    const ok = await stop.previewTone()
    if (attempt !== version || controller.signal.aborted) return
    previewFailed = !ok
    publish()
  }
  function edit(change: Change) {
    if (ready && !busy) void request(change)
  }
  async function system(enabled: boolean) {
    if (!enabled) return edit({system: false})
    if (permission() === 'default') {
      busy = true
      publish()
      try { await Notification.requestPermission() }
      catch { error(copy().permission) }
      busy = false
      publish()
    }
    if (controller.signal.aborted) return
    if (permission() === 'granted') edit({system: true})
    else if (permission() === 'default') error(copy().permission)
  }
  const unsubscribe = [ctx.sessions.list, ctx.workspaces.list, ctx.locale].map(source => source.subscribe(publish))
  window.addEventListener('focus', publish, {signal: controller.signal})
  const connect = () => {
    if (retrySync) retrySync()
    else void request('connect')
  }
  // Old themes provide no handoff service. Recheck ownership on module replacement
  // as well as on cold start, without interrupting unrelated plugin updates.
  const themeRevision = () => ctx.modules.manifest.modules.find(row => row.id === 'dsh-claude-style')?.rev
  let revision = themeRevision()
  unsubscribe.push(ctx.modules.entries.state.subscribe(() => {
    if (ctx.modules.entries.state.getSnapshot().syncing) return
    const next = themeRevision()
    if (next === revision) return publish()
    revision = next
    void request('connect')
  }))
  function dispose() {
    controller.abort()
    stop?.()
    unsubscribe.forEach(off => off())
    listeners.clear()
  }
  return { getSnapshot: () => state, subscribe, connect, edit, system, previewTone, dispose }
}
export type Store = ReturnType<typeof createStore>
export type State = ReturnType<Store['getSnapshot']>
