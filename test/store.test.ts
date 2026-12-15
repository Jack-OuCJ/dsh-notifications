import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from '../src/store.ts'
import { defaults } from '../src/settings.ts'

function source<T>(value: T) {
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    set(next: T) { value = next; listeners.forEach(fn => fn()) },
  }
}

test('loading an incompatible theme after startup leaves delivery with that theme', async t => {
  const state = source({syncing: false})
  const manifest = {modules: [] as {id: string;rev: string}[]}
  let legacy = false
  Object.assign(globalThis, { window: new EventTarget(), document: new EventTarget() })
  t.mock.method(globalThis, 'fetch', async () => legacy ? Response.json({error:'legacy'}, {status:409})
    : Response.json({settings:{ ...defaults, session: [], section: [], workspace: [] }}))
  const generation = source<{id: number}|undefined>({id:1})
  let available = false
  let check = async () => available
  const store = createStore({
    get: () => ({generation,retire(){}}),
    modules:{entries:{state},manifest},
    workspaces:{list:source({items:[],phase:'ready'})},
    sessions:{list:source({ids:[],byId:{},phase:'ready'}),refresh:async()=>{}},
    remote:{session:{list:async()=>await check() ? {ok:true,value:{items:[]}} : {ok:false}}},
    uiSession:{sessionStatus:source(new Map())}, uiWorkspace:{openSession(){}},locale:source({active:'zh'}),
  })
  t.after(store.dispose)
  store.connect()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getSnapshot().ready, true)
  state.set({syncing:true})
  manifest.modules.push({id:'dsh-claude-style',rev:'old'})
  legacy = true
  state.set({syncing:false})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getSnapshot().ready, false)
  assert.match(store.getSnapshot().problem,/Claude Style/)
  state.set({syncing:true})
  legacy = false
  manifest.modules.pop()
  state.set({syncing:false})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getSnapshot().ready, true)
  generation.set(undefined)
  generation.set({id:2})
  await new Promise(resolve => setImmediate(resolve))
  assert.match(store.getSnapshot().problem,/会话列表/)
  store.connect()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(store.getSnapshot().problem,/会话列表/)
  let resolveLate!: (result: boolean) => void
  const late = new Promise<boolean>(resolve => { resolveLate = resolve })
  check = () => late
  store.connect()
  available = true
  check = async () => available
  store.connect()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getSnapshot().problem, '')
  resolveLate(false)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getSnapshot().problem, '', 'late failure cannot override the successful retry')
})
