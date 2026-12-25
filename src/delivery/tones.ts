import type { Tone } from '../settings.ts'

type Note = [offset: number, hz: number, amplitude: number, decay: number, attack: number, bend?: number]
type Score = { duration: number; notes: Note[] }
const scores: Record<Exclude<Tone, 'classic'>, Score> = {
  night: { duration: .96, notes: [
    [0,293.66,.64,.18,.024], [.024,440,.42,.151,.025], [.064,554.37,.35,.163,.026], [.067,880,.08,.09,.016],
  ] },
  light: { duration: .46, notes: [
    [0,293.66,.55,.079,.012], [.009,440,.39,.073,.014], [.026,554.37,.29,.068,.017], [.029,880,.045,.041,.009],
  ] },
  warm: { duration: 1.18, notes: [
    [0,220,.39,.228,.03], [.008,293.66,.52,.245,.034], [.047,369.99,.33,.21,.036],
    [.086,440,.29,.195,.029], [.099,554.37,.19,.175,.034], [.012,587.32,.06,.095,.017],
  ] },
  air: { duration: 1.56, notes: [
    [0,293.66,.53,.209,.026], [.037,440,.38,.24,.035], [.112,659.25,.26,.28,.044], [.19,880,.125,.248,.05],
    [.239,554.37,.16,.256,.056], [.368,659.25,.075,.245,.069], [.443,881.4,.053,.223,.066], [.535,440,.063,.219,.077],
  ] },
  wood: { duration: .28, notes: [[0,440,1,.042,.002,-.09], [0,1180,.26,.018,.001], [.004,660,.28,.032,.003]] },
  cloud: { duration: .78, notes: [
    [0,392,.83,.105,.012], [0,784,.16,.05,.008], [.135,587.33,.72,.12,.014], [.136,1174.66,.09,.06,.009],
  ] },
  drop: { duration: .36, notes: [[0,515,.95,.062,.005,.66], [0,1030,.11,.026,.003,.66]] },
  bell: { duration: 1.12, notes: [
    [0,880,.52,.22,.006], [0,881.6,.22,.19,.007], [0,2340,.08,.067,.002], [.085,1318.51,.27,.145,.008],
  ] },
  bamboo: { duration: .41, notes: [
    [0,740,.74,.033,.002,-.035], [0,1650,.13,.014,.001], [.116,493.88,.96,.048,.003,-.04], [.116,1200,.19,.019,.001],
  ] },
}

export function synthesize(audio: AudioContext, bus: GainNode, tone: keyof typeof scores, volume: number) {
  const { duration, notes } = scores[tone]
  const start = audio.currentTime + .01
  const end = start + duration
  bus.gain.value = volume
  for (const [offset, hz, amplitude, decay, attack, bend] of notes) {
    const oscillator = audio.createOscillator()
    const envelope = audio.createGain()
    const at = start + offset
    oscillator.frequency.value = hz
    if (bend) {
      oscillator.frequency.setValueAtTime(hz, at)
      oscillator.frequency.exponentialRampToValueAtTime(hz * (1 + bend), at + .065)
    }
    envelope.gain.setValueAtTime(0, at)
    envelope.gain.linearRampToValueAtTime(amplitude, at + attack)
    const release = end - .015
    envelope.gain.exponentialRampToValueAtTime(amplitude * Math.exp(-(release - at - attack) / decay), release)
    envelope.gain.linearRampToValueAtTime(0, end)
    oscillator.connect(envelope)
    envelope.connect(bus)
    oscillator.start(at)
    oscillator.stop(end + .005)
  }
}
