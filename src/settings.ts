export const tones = ['night','light','warm','air','wood','cloud','drop','bell','bamboo','classic'] as const
export type Tone = typeof tones[number]
export const defaults = {
  system: false,
  tone: 'night' as Tone,
  sound: 'off' as 'off' | 'low' | 'medium' | 'high',
  background: true,
  finished: true,
  approval: true,
  answer: true,
  other: true,
}
export type Section = 'projects' | 'tasks'
export type Scope = 'section' | 'workspace' | 'session'
export type Rule = { scope: Scope; id: string; muted: boolean }
export type Change = Partial<typeof defaults> | Rule
export type Settings = typeof defaults & Record<Scope, readonly string[]>
export const endpoint = '/dsh-notifications/preferences'
