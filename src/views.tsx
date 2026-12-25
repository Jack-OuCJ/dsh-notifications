import type { CSSProperties, ReactNode } from 'react'
import { MenuItemButton, Switch, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { State, Store } from './store.ts'
import { tones, type Section, type Settings } from './settings.ts'

type Props = Pick<Store, 'previewTone' | 'edit' | 'system' | 'connect'> & { useAlerts<T>(select: (state: State) => T): T }
const secondary = 'var(--dsw-alias-label-secondary)'
const row: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, padding: '11px 0', fontSize: 14, lineHeight: '20px' }
const note = { color: secondary, fontSize: 12, lineHeight: '18px' }
const divider = { borderTop: '0.5px solid var(--dsw-alias-border-l2)', paddingTop: 14, marginTop: 6 }
const action: CSSProperties = { background: 'transparent', color: 'inherit', border: '1px solid var(--dsw-alias-border-l2)', padding: '4px 10px', borderRadius: 8, fontSize: 13, cursor: 'pointer' }

function Row({label, children}: {label: string; children: ReactNode}) {
  return <div style={row}><span style={{flex: '1 1 130px', overflowWrap:'anywhere'}}>{label}</span>{children}</div>
}

export function Preferences({useAlerts, previewTone, edit, system, connect}: Props) {
  const {settings, busy, ready, previewFailed, text: t, problem, permission, title} = useAlerts(state => state)
  const blocked = permission === 'denied' || permission === 'unsupported'
  const warning = blocked ? t[permission] : settings.system && permission !== 'granted' ? t.permission : ''
  function toggle(label: string, value: boolean, onChange: (enabled: boolean) => void, disabled = false) {
    return <Row label={label} key={label}><Switch checked={value} label={label} disabled={disabled || busy} onChange={onChange} /></Row>
  }
  const level = settings.sound
  const events = ['finished', 'approval', 'answer', 'other'] as const
  const sections = ['projects', 'tasks'] as const
  return <div style={{ paddingBlock: 4 }}>
    {problem && <div style={row} role="alert"><span style={{...note,flex:1}}>{problem}</span>
      <button type="button" style={action} disabled={busy} onClick={connect}>{t.retry}</button></div>}
    {!ready ? !problem && <div style={row}>{t.loading}</div> : <>
      {toggle(t.system, settings.system && permission === 'granted', system, blocked)}
      {warning && <div style={note} role="status">{warning}</div>}
      {toggle(t.background, settings.background, background => edit({background}))}
      {toggle(t.sound, level !== 'off', enabled => edit({sound: enabled ? 'low' : 'off'}))}
      {level === 'off' && <div style={note}>{t.toneHint}</div>}
      {level !== 'off' && <Row label={t.tone}>
        <div style={{display:'flex', gap:8, flexWrap:'wrap'}}>
          <select aria-label={t.tone} value={settings.tone} disabled={busy} style={action}
            onChange={e => edit({tone: e.currentTarget.value as Settings['tone']})}>
            {tones.map(id => <option key={id} value={id}>{t[id]}</option>)}
          </select>
          <button type="button" style={action} disabled={busy} onClick={previewTone}>{t.preview}</button>
        </div>
      </Row>}
      {previewFailed && <div role="alert" style={note}>{t.previewFailed}</div>}
      {level !== 'off' && <Row label={t.volume}><select aria-label={t.volume} value={level} disabled={busy} style={action}
        onChange={e => edit({sound: e.currentTarget.value as Settings['sound']})}>
        {(['low','medium','high'] as const).map(id => <option key={id} value={id}>{t[id]}</option>)}
      </select></Row>}
      <div style={divider}><strong style={note}>{t.events}</strong></div>
      {events.map(key => toggle(t[key], settings[key], enabled => edit({[key]:enabled})))}
      <div style={divider}><strong style={{fontSize:14}}>{t.mute}</strong><div style={note}>{t.hint}</div></div>
      {sections.map(id => toggle(`${t[id]} · ${t.mute}`, settings.section.includes(id), muted => edit({scope:'section',id,muted})))}
      {(['workspace','session'] as const).map(scope => settings[scope].map(id => {
        const label = `${t[scope]} · ${title(scope,id)}`
        return <Row key={`${scope}:${id}`} label={label}><button type="button" style={action} aria-label={`${t.remove} ${label}`}
          disabled={busy} onClick={() => edit({scope,id,muted:false})}>{t.remove}</button></Row>
      }))}
    </>}
  </div>
}

export function Bell() {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3l18 18M9 4a6 6 0 0 1 9 5v2l1 3M6 7a7 7 0 0 0-.4 3c0 4-2.6 5-2.6 7h14M10 20a2.5 2.5 0 0 0 4 0"/>
  </svg>
}

export function HoverSources({useAlerts, sessionId}: Props & {sessionId: string}) {
  const label = useAlerts(state => sourceLabel(state, sessionId))
  return label ? <div style={{color: 'var(--dsw-alias-hovercard-label-secondary)', fontSize: 12, lineHeight: '16px'}}>{label}</div> : null
}

function sourceLabel(state: State, sessionId?: string, workspaceId?: string) {
  const sources = sessionId ? state.sources('session',sessionId) : state.sources('workspace',workspaceId!)
  return state.ready && sources?.length ? state.text.sources + sources.map(key => state.text[key]).join(' · ') : ''
}

export function Muted({useAlerts, workspaceId, sessionId}: Props & {workspaceId?: string; sessionId?: string}) {
  const label = useAlerts(state => sourceLabel(state, sessionId, workspaceId))
  return label ? <Tooltip label={label} portal><span role="img" aria-label={label} style={{display:'inline-flex', color:secondary, flexShrink:0}}><Bell/></span></Tooltip> : null
}

export function SectionItem({useAlerts, edit, section, close}: Props & {section: Section; close(): void}) {
  const {settings, ready, busy, text} = useAlerts(state => state)
  if (!ready) return null
  const active = settings.section.includes(section)
  return <MenuItemButton icon={<Bell/>} separatorBefore disabled={busy} onSelect={() => {
    edit({scope:'section',id:section,muted:!active})
    close()
  }}>{active ? text.disable : text.enable}</MenuItemButton>
}
