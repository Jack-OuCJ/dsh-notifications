import test from 'node:test'
import assert from 'node:assert/strict'
import { preferences, type Profile } from '../src/profile.ts'

test('existing volume survives the new tone default and tone changes persist', async () => {
  const open = fixture()
  await open().edit({sound: 'medium'})
  assert.equal((await open().connect()).tone, 'night')
  await open().edit({tone: 'warm'})
  await assert.rejects(open().edit({tone: 'unknown'} as never))
  const saved = await open().connect()
  assert.equal(saved.tone, 'warm')
  assert.equal(saved.sound, 'medium')
})

test('failed handoff blocks delivery, retry preserves explicit choices and never reimports', async () => {
  const open = fixture()
  const profile = open()
  await profile.edit({system: false})
  const legacy = {
    read: () => ({ systemNotifications: true, soundCues: 'soft' as const, retired: false }),
    retire: async () => { throw Error('read only') },
  }
  await assert.rejects(profile.connect(legacy), {cause: new Error('read only')})
  const migrated = await open().connect({ ...legacy, retire: async () => {} })
  assert.equal(migrated.system, false)
  assert.equal(migrated.sound, 'low')
  await profile.edit({sound: 'off'})
  assert.equal((await open().connect({...legacy, retire: async () => {}})).sound, 'off')
})

test('reinstalling a theme with new defaults cannot replace an earlier import', async () => {
  const open = fixture()
  const theme = {
    read: () => ({systemNotifications: false, soundCues: 'off' as const, retired: false}),
    retire: async () => {},
  }
  await open().connect(theme)
  const restored = await open().connect({ ...theme, read: () => ({systemNotifications: true, soundCues: 'clear', retired: false}) })
  assert.equal(restored.system, false)
  assert.equal(restored.sound, 'off')
})

test('unmuting a section does not erase the explicit workspace and session rules', async () => {
  const open = fixture()
  const profile = open()
  for (const scope of ['workspace', 'session', 'section'] as const) {
    await profile.edit({scope, id: 'tasks', muted: true})
  }
  await profile.edit({scope: 'section', id: 'tasks', muted: false})
  const result = await open().connect()
  assert.deepEqual(result.section, [])
  assert.deepEqual(result.workspace, ['tasks'])
  assert.deepEqual(result.session, ['tasks'])
  await assert.rejects(profile.edit({scope: 'section', id: 'today', muted: true}))
})

function fixture() {
  let current: Profile = {}
  const domain = { get: () => current, async set(next: Profile) { current = structuredClone(next) } }
  return () => preferences(domain)
}

test('channels start off and independent edits survive a new connection', async () => {
  const open = fixture()
  const profile = open()
  const defaults = await profile.connect()
  assert.equal(defaults.system, false)
  assert.equal(defaults.sound, 'off')
  await Promise.all([profile.edit({system: true}), profile.edit({sound: 'low'})])
  const saved = await open().connect()
  assert.equal(saved.system, true)
  assert.equal(saved.sound, 'low')
})
