import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { tones as choices } from '../src/settings.ts'
import { startDelivery, type DeliveryContext, type DeliveryStore } from '../src/delivery.ts'

function source<T>(value: T) {
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    publish(next: T) {
      value = next
      for (const listener of listeners) listener()
    },
  }
}

type State = { running?: boolean; pendingInteraction?: { key: string; kind: string; reason?: string; questions?: {question: string}[] } }
function setup(t: TestContext, initial: Record<string, State> = {}, phase = 'ready') {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const notes: Notice[] = []
  const opened: string[] = []
  class Notice {
    static permission = 'granted'
    title: string
    options: NotificationOptions
    onclick?: () => void
    closed = false
    constructor(title: string, options: NotificationOptions) {
      this.title = title
      this.options = options
      notes.push(this)
    }
    close() { this.closed = true }
  }
  const page = Object.assign(new EventTarget(), { hidden: true, hasFocus: (): boolean => false })
  const tones: number[] = []
  class Audio {
    static closed = false
    state = 'running'
    currentTime = 0
    destination = {}
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} }, connect() {} }
    }
    createOscillator() {
      const frequency = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }
      return { frequency, connect() {}, start() { tones.push(frequency.value) }, stop() {} }
    }
    async close() { Audio.closed = true }
  }
  const browser = { focus() {}, Notification: Notice, AudioContext: Audio }
  Object.assign(globalThis, browser, { document: page, window: browser })
  const prefs: ReturnType<DeliveryStore['get']> = {
    system: true, background: true, sound: 'off', tone: 'classic', finished: true, approval: true, answer: true, other: true,
  }
  const generation = source<{ id: number } | undefined>({ id: 1 })
  const ctx = {
    sessions: {
      list: source({ phase, ids: ['a', 'b', 'child'], byId: {
        a: { displayTitle: 'Alpha', running: true },
        b: { displayTitle: 'Beta', running: false },
        child: { displayTitle: 'Child', running: true, origin: 'subagent' },
      } }),
      refresh: async () => {},
    },
    uiSession: { sessionStatus: source(new Map(Object.entries(initial))) },
    uiWorkspace: { openSession(id: string) { opened.push(id) } },
    get: () => ({ generation }),
    remote: { session: { list: async (): Promise<{ok: false} | {ok: true; value: {items: []}}> => ({ok: true, value: {items: []}}) } },
  }
  const errors: string[] = []
  const rules = source<Record<string, boolean | undefined>>({})
  const stop = startDelivery(ctx, {
    get: () => prefs, muteCheck: id => () => id in rules.getSnapshot() ? rules.getSnapshot()[id] : false, subscribe: rules.subscribe,
    error: message => errors.push(message), zh: () => true,
  })
  t.after(stop)
  const publish = (snapshot: Record<string, State>) => ctx.uiSession.sessionStatus.publish(new Map(Object.entries(snapshot)))
  return { notes, opened, publish, prefs, ctx, generation, Notice, Audio, tones, errors, stop, page, rules, flush: () => t.mock.timers.tick(200) }
}

for (const method of ['events', 'page'] as const) test(`${method} previews the session title and final public reply, not code or reasoning`, async t => {
  const {ctx, publish, flush, notes} = setup(t)
  const session: DeliveryContext['remote']['session'] = ctx.remote.session
  const requests: object[] = []
  session[method] = async (request, signal) => {
    requests.push(request)
    signal.throwIfAborted()
    return {ok: true, value: {records: [
      {event: {type: 'assistant/message', data: {turn: 2, message: {content: [
        {type:'reasoning',text:'private'}, {type:'text',text:'**完成**\n```sh\nsecret\n```\n[查看](https://example.org)'},
      ]}}}}, {event: {type:'turn/end', data:{turn:2, reason:{kind:'completed'}}}},
    ]}}
  }
  publish({a:{running:false}})
  flush()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests, [{address: {kind:'session', sessionId:'a'}, maxMessages:1}])
  assert.deepEqual(notes.map(n => [n.title, n.options.body]), [['Alpha', '完成 查看']])
})

test('a failed events read falls back to the label without retrying through page', async t => {
  const {ctx, publish, flush, notes} = setup(t)
  const session: DeliveryContext['remote']['session'] = ctx.remote.session
  const calls: string[] = []
  session.events = async () => { calls.push('events'); throw new Error('offline') }
  session.page = async () => { calls.push('page'); return {ok:false} }
  publish({a:{running:false}})
  flush()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['events'])
  assert.deepEqual(notes.map(n => [n.title, n.options.body]), [['Alpha', '运行结束']])
})

test('empty turn never replays a previous answer', async t => {
  const {ctx, publish, flush, notes} = setup(t)
  const session: DeliveryContext['remote']['session'] = ctx.remote.session
  session.page = async () => ({ok:true, value:{records:[
    {event:{type:'assistant/message',data:{turn:1,message:{content:[{type:'text',text:'previous'}]}}}},
    {event:{type:'turn/end',data:{turn:2,reason:{kind:'completed'}}}},
  ]}})
  publish({a:{running:false}})
  flush()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(notes[0].options.body, '运行结束')
})

test('questions and approval requests show details', t => {
  const {publish, flush, notes} = setup(t)
  publish({a:{pendingInteraction:{kind:'question',key:'q',questions:[{question:'继续吗？'}]}}})
  flush()
  publish({a:{pendingInteraction:{kind:'approval',key:'a',reason:'读取目录'}}})
  flush()
  assert.deepEqual(notes.map(n => n.options.body), ['继续吗？','读取目录'])
})

test('AC03: only a top-level running → stopped transition notifies, and click opens that session', t => {
  const { notes, opened, publish, flush } = setup(t)
  flush()
  publish({ a: { running: true }, child: { running: false } })
  flush()
  assert.equal(notes.length, 0)
  publish({ a: { running: false } })
  flush()
  publish({ a: { running: false } })
  flush()
  assert.deepEqual(notes.map(n => [n.title, n.options.body, n.options.silent]), [['Alpha', '运行结束', true]])
  notes[0].onclick?.()
  assert.deepEqual(opened, ['a'])
  assert.ok(notes[0].closed)
})

function request(kind: string, key: string) {
  return { pendingInteraction: { kind, key } }
}

test('AC03: new request keys cue once, requests outrank stops and respect category switches', t => {
  const { notes, publish, prefs, flush } = setup(t, { child: request('approval', 'existing') })
  flush()
  publish({ a: { running: false }, child: request('approval', 'existing') })
  publish({ a: { running: false, ...request('approval', '1') }, child: request('approval', 'existing') })
  flush()
  publish({ a: { running: false, ...request('approval', '1') } })
  flush()
  publish({ a: { running: false, ...request('approval', '2') } })
  flush()
  publish({ child: request('question', '3') })
  flush()
  prefs.answer = false
  publish({ b: request('question', '4') })
  flush()
  publish({ b: request('plan-review', '5') })
  flush()
  assert.deepEqual(notes.map(n => [n.title, n.options.body]), [
    ['Alpha', '等待授权'], ['Alpha', '等待授权'], ['Child', '等待回答'], ['Beta', '等待处理'],
  ])
})

test('AC04: reconnect drops buffered events and waits for the current generation’s list refresh', async t => {
  const { notes, publish, generation, ctx, flush } = setup(t)
  publish({ b: request('approval', 'old') })
  generation.publish(undefined)
  flush()
  function deferred() {
    let resolve!: () => void
    const promise = new Promise<void>(accept => { resolve = accept })
    return { promise, resolve }
  }
  const stale = deferred()
  const current = deferred()
  ctx.sessions.refresh = () => stale.promise
  generation.publish({ id: 2 })
  generation.publish(undefined)
  ctx.sessions.refresh = () => current.promise
  generation.publish({ id: 3 })
  stale.resolve()
  await stale.promise
  // DSH leaves the catalog phase at 'ready' through reconnects.
  const { list } = ctx.sessions
  const { byId } = list.getSnapshot()
  list.publish({ ...list.getSnapshot(), byId: { ...byId, a: { ...byId.a, running: false } } })
  publish({ a: { running: false }, b: request('question', 'offline') })
  flush()
  current.resolve()
  await current.promise
  await new Promise(resolve => setImmediate(resolve))
  flush()
  assert.equal(notes.length, 0)
  publish({ a: { running: true }, b: request('question', 'offline') })
  publish({ a: { running: false }, b: request('question', 'offline') })
  flush()
  assert.deepEqual(notes.map(n => n.title), ['Alpha'])
  generation.publish(undefined)
  publish({})
  ctx.sessions.refresh = async () => {}
  generation.publish({ id: 4 })
  await new Promise(resolve => setImmediate(resolve))
  publish({ b: request('question', 'offline') })
  flush()
  assert.deepEqual(notes.map(n => n.title), ['Alpha'], 'a late restored question is already known')
})

test('AC04: a resolved refresh with an unavailable host list cannot resume stale delivery', async t => {
  const { notes, publish, generation, ctx, flush, errors } = setup(t)
  generation.publish(undefined)
  ctx.remote.session.list = async () => ({ok:false})
  generation.publish({id:2})
  await new Promise(resolve => setImmediate(resolve))
  publish({ a: {running:false} })
  flush()
  assert.equal(notes.length,0)
  assert.equal(errors.length,1)
})

test('preview respects mute, supports every tone and matches delivery', async t => {
  const { prefs, stop, tones, errors, publish, flush } = setup(t)
  await stop.previewTone()
  assert.equal(tones.length, 0)
  prefs.sound = 'medium'
  for (const tone of choices) {
    prefs.tone = tone
    await stop.previewTone()
    assert.ok(tones.length, tone)
    tones.length = 0
  }
  prefs.tone = 'night'
  await stop.previewTone()
  const chord = tones.splice(0)
  assert.deepEqual(chord, [293.66, 440, 554.37, 880])
  publish({ b: request('approval', 'night') })
  flush()
  assert.deepEqual(tones, chord)
  assert.deepEqual(errors, [])
})

test('AC01/02/04: permission and visibility gate only system notices; audio is independent', t => {
  const { notes, publish, page, prefs, Notice, tones, flush, stop, Audio } = setup(t)
  prefs.sound = 'low'
  Notice.permission = 'denied'
  publish({ a: { running: false } })
  flush()
  Notice.permission = 'granted'
  page.hidden = false
  page.hasFocus = () => true
  publish({ b: request('approval', 'in-view') })
  page.hidden = true
  flush()
  prefs.system = false
  publish({ b: request('approval', 'sound-only') })
  flush()
  assert.equal(notes.length, 0)
  assert.equal(tones.length, 3)
  assert.notEqual(tones[0], tones[1])
  prefs.system = true
  prefs.sound = 'off'
  publish({ b: request('approval', 'hidden') })
  flush()
  page.hidden = false
  page.hasFocus = () => false
  publish({ b: request('approval', 'unfocused') })
  flush()
  page.hasFocus = () => true
  prefs.background = false
  publish({ b: request('approval', 'foreground') })
  flush()
  assert.equal(tones.length, 3)
  assert.equal(notes.length, 3)
  publish({ b: request('approval', 'disposed') })
  stop()
  flush()
  assert.equal(notes.length, 3)
  assert.ok(notes.every(note => note.closed))
  assert.ok(Audio.closed)
})

test('AC07/08: filter muted sessions before summarizing; a muted interval consumes the event', t => {
  const { notes, publish, prefs, rules, tones, opened, flush } = setup(t)
  prefs.sound = 'high'
  publish({ a: { running: false }, b: request('question', '1'), child: request('approval', '2') })
  rules.publish({ child: true })
  flush()
  assert.equal(notes.length, 1)
  assert.equal(tones.length, 1)
  assert.equal(notes[0].title, '2 个会话')
  assert.equal(notes[0].options.body, 'Beta：等待回答\nAlpha：运行结束')
  notes[0].onclick?.()
  assert.deepEqual(opened, ['b'])

  publish({ b: request('question', '3'), child: request('approval', '4') })
  rules.publish({ b: true })
  rules.publish({})
  flush()
  assert.equal(notes.length, 1)
  assert.equal(tones.length, 1)

  publish({ b: request('question', '5'), child: request('approval', '6') })
  rules.publish({ b: true, child: true })
  flush()
  assert.equal(notes.length, 1)
  assert.equal(tones.length, 1)
})

test('AC05/06/09: unknown owners wait without blocking known ones, then inherit current rules', t => {
  const { notes, publish, prefs, rules, tones, flush } = setup(t)
  prefs.sound = 'medium'
  rules.publish({ child: undefined, b: undefined })
  publish({ a: { running: false }, child: request('approval', '1'), b: request('question', '2') })
  flush()
  assert.deepEqual(notes.map(n => n.title), ['Alpha'])
  rules.publish({ child: true, b: false })
  flush()
  rules.publish({})
  flush()
  assert.deepEqual(notes.map(n => n.title), ['Alpha', 'Beta'])
  assert.equal(tones.length, 2)

  rules.publish({ child: undefined })
  publish({ child: request('approval', '3') })
  flush()
  publish({}) // already handled before ownership arrives
  rules.publish({})
  flush()
  assert.equal(notes.length, 2)
  assert.equal(tones.length, 2)
})

test('AC03/08: a disabled replacement cannot release an obsolete request from the buffer', t => {
  const { notes, publish, prefs, tones, flush } = setup(t)
  prefs.sound = 'low'
  prefs.answer = false
  publish({ b: request('approval', '1') })
  publish({ b: request('question', '2') })
  flush()
  assert.equal(notes.length, 0)
  assert.equal(tones.length, 0)
})

test('AC03: changing interaction precedence does not notify twice for the same pending key', t => {
  const { notes, publish, flush } = setup(t)
  publish({ b: request('approval', '1') })
  flush()
  publish({ b: request('question', '2') })
  flush()
  publish({ b: request('approval', '1') })
  flush()
  assert.deepEqual(notes.map(n => n.options.body), ['等待授权', '等待回答'])
})

test('AC03: revealing a hidden question or reviewing settled answers is not a new request', t => {
  const { notes, publish, flush } = setup(t)
  const question = request('question', 'call-1')
  publish({ b: question })
  flush()
  publish({})
  publish({ b: question })
  flush()
  let state = 'open'
  const restored = { key: 'old', kind: 'question', getSnapshot: () => ({state}) }
  publish({ b: {pendingInteraction: restored} })
  state = 'continued'
  flush()
  const review = { key: 'call-2', kind: 'question', review: [] }
  publish({ b: { pendingInteraction: review } })
  flush()
  assert.deepEqual(notes.map(n => n.options.body), ['等待回答'])
})

test('AC04: status arriving before the initial catalog forms a baseline, not a new request', t => {
  const { notes, publish, ctx, flush } = setup(t, {}, 'pending')
  const { list } = ctx.sessions
  publish({ b: request('question', 'initial') })
  list.publish({ ...list.getSnapshot(), phase: 'ready' })
  flush()
  assert.equal(notes.length, 0)
  const { byId } = list.getSnapshot()
  list.publish({ ...list.getSnapshot(), byId: { ...byId, a: { ...byId.a, running: false } } })
  flush()
  assert.deepEqual(notes.map(n => n.title), ['Alpha'])
})

test('AC08: recheck channel settings, event kind and focus at delivery time', t => {
  const { notes, publish, prefs, page, tones, flush } = setup(t)
  prefs.sound = 'high'
  publish({ b: request('approval', '1') })
  prefs.sound = 'off'
  prefs.system = false
  flush()
  prefs.system = true
  prefs.sound = 'high'
  publish({ b: request('approval', '2') })
  prefs.approval = false
  flush()
  publish({ b: request('question', '3') })
  page.hidden = false
  page.hasFocus = () => true
  flush()
  assert.equal(notes.length, 0)
  assert.equal(tones.length, 1)
})
