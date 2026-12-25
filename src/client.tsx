import { createStore, type Context, type State } from './store.ts'
import { Bell, HoverSources, Muted, Preferences, SectionItem } from './views.tsx'

export const name = 'dsh-notifications'
export const inject = ['slots', 'contextMenus', 'locale', 'sessions', 'workspaces', 'uiSession', 'uiSession.sessionStatus', 'uiWorkspace', 'connection', 'remote', 'remote.session', 'modules']

type Target = 'workspace' | 'session'
type Dispose = () => void
type Client = Context & {
  effect(install: () => Dispose): void
  inject(services: string[], apply: () => void): void
  slots: {
    inject(slot: string, install: () => Dispose): void
    register(spec: {name: string; id?: string; key?: string; order?: number; inject?: () => object}, component: typeof Bell | typeof Muted | typeof HoverSources | typeof Preferences | typeof SectionItem): Dispose
  }
  contextMenus: {
    register(spec: {
      id: string; target: Target; order: number; observe(): object[]
      resolve(row: {sessionId: string; workspaceId: string}): {id: string; icon: {key: string}; label: string; disabled: boolean; run(): void}[]
    }): Dispose
  }
}

function menuLabel(state: State, target: Target, id: string, active: boolean) {
  const t = state.text
  const inherited = state.sources(target, id)?.filter(source => source !== target)
  const label = active ? t.disable : t.enable
  return inherited?.length ? `${label} · ${t.inherited} ${inherited.map(key => t[key]).join(' / ')}` : label
}

export function apply(ctx: Client) {
  const store = createStore(ctx)
  ctx.effect(() => store.dispose)
  const filters = ctx.uiWorkspace.dockUnreadFilters
  if (filters) {
    ctx.effect(() => filters.register({
      subscribe: store.subscribe,
      excludes: id => Boolean(store.getSnapshot().sources('session', id)?.length),
    }))
  }
  const inject = () => ({ hooks: { alerts: store }, previewTone: store.previewTone, edit: store.edit, connect: store.connect, system: store.system })
  function register(name: string, component: typeof Muted | typeof HoverSources | typeof Preferences | typeof SectionItem) {
    ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'dsh-notifications', order: 100, inject }, component))
  }
  register('settings.general.group.notifications.item', Preferences)
  register('sidebar.session.row.trailing', Muted)
  register('sidebar.session.row.hover', HoverSources)
  register('sidebar.workspace.row.trailing', Muted)
  register('sidebar.workspaces.section.menu.item', SectionItem)
  const key = 'dsh-notifications.mute'
  ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({ name: 'contextMenu.icon', key }, Bell))
  for (const target of ['workspace', 'session'] as const) {
    ctx.effect(() => ctx.contextMenus.register({
      id: `${key}.${target}`, target, order: 270, observe: () => [store],
      resolve(row) {
        const state = store.getSnapshot()
        if (!state.ready) return []
        const id = target === 'workspace' ? row.workspaceId : row.sessionId
        const active = state.settings[target].includes(id)
        return [{
          id: 'mute', label: menuLabel(state, target, id, active), icon: { key }, disabled: state.busy,
          run: () => store.edit({scope:target, id, muted:!active}),
        }]
      },
    }))
  }
  store.connect()
  ctx.inject(['claudeStyleNotifications'], () => {
    if (store.getSnapshot().ready) store.connect()
  })
}
