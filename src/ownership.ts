import type { Scope, Section, Settings } from './settings.ts'

export type Workspace = { workspaceId: string; title: string; sessionIds: readonly string[] }
export type Workspaces = { phase: string; state?: string; items: readonly Workspace[] }
export type Sessions = { phase: string; byId: Readonly<Record<string, { origin?: string; parentId?: string; displayTitle?: string }>> }
export type Source = Section | 'workspace' | 'session'
export function ownership(settings: Settings, sessions: Sessions, workspaces: Workspaces,
  classify: (workspace: Workspace) => Section = w => w.title.startsWith('[Agent]') ? 'tasks' : 'projects') {
  const rows = new Map(workspaces.items.map(row => [row.workspaceId, row]))
  const membership = new Map<string, Workspace>()
  for (const row of rows.values()) for (const id of row.sessionIds) membership.set(id, row)
  const muted = { workspace: new Set(settings.workspace), session: new Set(settings.session) }

  function sources(scope: Exclude<Scope, 'section'>, id: string, atEvent = settings): Source[] | undefined {
    const isMuted = (level: 'workspace' | 'session', key: string) =>
      muted[level].has(key) || (atEvent !== settings && atEvent[level].includes(key))
    if (workspaces.phase !== 'ready' || workspaces.state === 'error' || workspaces.state === 'loading') {
      return isMuted(scope, id) ? [scope] : undefined
    }
    const result: Source[] = []
    let workspace = rows.get(id)
    if (scope === 'session') {
      if (sessions.phase !== 'ready') return
      const seen = new Set<string>()
      while (true) {
        const row = sessions.byId[id]
        if (!row || seen.has(id)) return
        seen.add(id)
        if (isMuted('session', id) && !result.length) result.push('session')
        if (row.origin !== 'subagent') break
        if (!row.parentId) return
        id = row.parentId
      }
      workspace = membership.get(id)
    }
    if (workspace) {
      if (isMuted('workspace', workspace.workspaceId)) result.push('workspace')
      const section = classify(workspace)
      if (settings.section.includes(section) || atEvent.section.includes(section)) result.push(section)
    }
    return result
  }
  function title(scope: 'workspace' | 'session', id: string) {
    return (scope === 'workspace' ? rows.get(id)?.title : sessions.byId[id]?.displayTitle) || id
  }
  return { sources, title }
}

export function pendingMute(id: string, atEvent: Settings) {
  let previous = atEvent
  return (settings: Settings, sources?: ReturnType<typeof ownership>['sources']) => {
    // A pending cue must survive neither a direct nor an inherited mute interval.
    if (settings !== previous) {
      previous = settings
      atEvent = {
        ...atEvent,
        section: [...new Set([...atEvent.section, ...settings.section])],
        workspace: [...new Set([...atEvent.workspace, ...settings.workspace])],
        session: [...new Set([...atEvent.session, ...settings.session])],
      }
    }
    const active = sources?.('session', id, atEvent)
    return active && active.length > 0
  }
}
