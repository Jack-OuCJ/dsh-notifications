import type { DeliveryContext, DeliveryStore } from '../delivery.ts'

const volume = { low: 0.06, medium: 0.12, high: 0.2 }

export function browserOutput(ctx: DeliveryContext, store: DeliveryStore) {
  const open = new Set<Notification>()
  let audio: AudioContext | undefined

  function canNotify() {
    const { system, background } = store.get()
    return system && (!background || document.hidden || !document.hasFocus())
      && typeof Notification === 'function' && Notification.permission === 'granted'
  }

  function close(note: Notification) {
    note.onclick = note.onerror = note.onclose = null
    open.delete(note)
    note.close()
  }

  function notify(id: string, title: string, body: string) {
    const failed = () => store.error(store.zh() ? '无法显示系统通知，请检查通知权限。' : 'Could not display a notification. Check notification permissions.')
    try {
      const note = new Notification(title, { body, silent: true, tag: `dsh-notifications:${id}` })
      open.add(note)
      note.onclick = () => {
        close(note)
        window.focus()
        ctx.uiWorkspace.openSession(id)
      }
      note.onclose = () => { open.delete(note) }
      note.onerror = () => {
        open.delete(note)
        failed()
      }
    } catch {
      failed()
    }
  }

  function soundFailed() {
    store.error(store.zh() ? '无法播放提示音，请检查浏览器的声音设置。' : 'Could not play the cue. Check browser sound settings.')
  }

  function play(action: boolean) {
    const level = store.get().sound
    if (level === 'off') return
    try {
      audio ??= new AudioContext()
      // Don't queue a stale sound that could play on the next user gesture.
      if (audio.state !== 'running') return soundFailed()
      const at = audio.currentTime
      const gain = audio.createGain()
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(volume[level], at + 0.006)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2)
      gain.connect(audio.destination)
      const tone = audio.createOscillator()
      tone.frequency.value = action ? 560 : 760
      tone.connect(gain)
      tone.start(at)
      tone.stop(at + 0.21)
    } catch {
      soundFailed()
    }
  }

  function unlock() {
    if (store.get().sound === 'off' || audio?.state === 'running') return
    try {
      audio ??= new AudioContext()
      if (audio.state === 'suspended') void audio.resume().catch(soundFailed)
    } catch {
      soundFailed()
    }
  }
  document.addEventListener('pointerdown', unlock, true)
  document.addEventListener('keydown', unlock, true)
  function dispose() {
    document.removeEventListener('pointerdown', unlock, true)
    document.removeEventListener('keydown', unlock, true)
    for (const note of open) close(note)
    if (audio) void audio.close().catch(() => {})
    audio = undefined
  }
  return { canNotify, notify, play, dispose }
}
