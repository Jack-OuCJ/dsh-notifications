import test from 'node:test'
import assert from 'node:assert/strict'
import { ownership, pendingMute } from '../src/ownership.ts'
import { defaults, type Settings } from '../src/settings.ts'

const prefs: Settings = { ...defaults, section: ['tasks'], workspace: ['w'], session: ['a'] }
const sessions = {phase: 'ready', byId: { a: {}, b: {}, c: {}, child: {origin: 'subagent', parentId: 'a'}, nested: {origin: 'subagent', parentId: 'child'}, missing: {origin: 'subagent', parentId: 'unknown'} }}
const items = [{workspaceId: 'w', title: '[Agent] One', sessionIds: ['a','b'] }]

test('nested interactions inherit all sources, but unrelated sessions do not', () => {
  const list = ownership(prefs, sessions, {phase: 'ready', items})
  assert.deepEqual(list.sources('session', 'nested'), ['session', 'workspace', 'tasks'])
  assert.deepEqual(list.sources('session', 'b'), ['workspace', 'tasks'])
  assert.deepEqual(list.sources('workspace', 'w'), ['workspace', 'tasks'])
  assert.deepEqual(list.sources('session', 'c'), [])
  assert.equal(list.sources('session', 'missing'), undefined)
  assert.equal(ownership(prefs, sessions, {phase: 'pending', items: []}).sources('session','c'), undefined)
  const reconnect = ownership(prefs, sessions, {phase: 'ready', state: 'loading', items: []})
  assert.equal(reconnect.sources('session','c'), undefined)
  assert.deepEqual(reconnect.sources('session','a'), ['session'])
})

test('events waiting for membership still respect the rules at the time they occurred', () => {
  const cleared = {...prefs, section: [], session: [], workspace: []}
  const loaded = ownership(cleared, sessions, {phase:'ready',items})
  assert.deepEqual(loaded.sources('session','nested'), [])
  assert.deepEqual(loaded.sources('session','nested',prefs), ['session','workspace','tasks'])
})

test('a temporary section mute during reconnect consumes deferred child alerts', () => {
  const initial = { ...prefs, section: [], session: [], workspace: [] }
  const pending = pendingMute('nested', initial)
  const stale = ownership(initial, sessions, {phase:'ready',state:'loading',items:[]})
  assert.equal(pending(initial, stale.sources), undefined)
  assert.equal(pending({...initial,section:['tasks']}, stale.sources), undefined)
  assert.equal(pending(initial, stale.sources), undefined)
  assert.equal(pending(initial, ownership(initial, sessions, {phase:'ready',items}).sources), true)
})

test('workspace and session identity survive section changes; host classification wins', () => {
  const moved = ownership(prefs, sessions, {phase:'ready', items}, () => 'projects')
  assert.deepEqual(moved.sources('session','a'), ['session','workspace'])
  const next = ownership(prefs, sessions, {phase:'ready', items: [{workspaceId:'tomorrow', title:'[Agent] Next', sessionIds:['c']}]})
  assert.deepEqual(next.sources('session','c'), ['tasks'])
})
