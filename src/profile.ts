import { z } from 'zod'
import { defaults, tones, type Change, type Settings } from './settings.ts'

const fields = z.strictObject({
  tone: z.enum(tones),
  system: z.boolean(), sound: z.enum(['off', 'low', 'medium', 'high']), background: z.boolean(),
  finished: z.boolean(), approval: z.boolean(), answer: z.boolean(), other: z.boolean(),
}).partial()
export class HandoffError extends Error {}

export interface Legacy {
  read(): { systemNotifications: boolean; soundCues: 'off' | 'soft' | 'clear'; retired: boolean }
  retire(): Promise<void>
}
const id = z.string().min(1).max(512)
const section = z.enum(['projects', 'tasks'])
const rule = z.strictObject({ scope: z.enum(['section', 'workspace', 'session']), id, muted: z.boolean() })
export const schema = fields.extend({
  imported: fields.optional(), section: z.array(section).optional(),
  workspace: z.array(id).optional(), session: z.array(id).optional(),
})
export type Profile = z.infer<typeof schema>
export interface Storage {
  get(): Profile
  set(value: Profile): Promise<void>
}

function resolve({ imported, ...profile }: Profile): Settings {
  return { ...defaults, section: [], workspace: [], session: [], ...imported, ...profile }
}

export function preferences(storage: Storage) {
  let tail = Promise.resolve()
  // Serialize read-modify-write across windows, including a first import.
  function run(action: () => Promise<Settings>) {
    const result = tail.then(action)
    tail = result.then(() => {}, () => {})
    return result
  }
  return {
    connect: (theme?: Legacy) => run(async () => {
      const saved = storage.get()
      const legacy = theme?.read()
      if (theme && legacy && !legacy.retired) {
        // Keep the original values separate so a retry cannot overwrite user edits.
        const sound = { off: 'off', soft: 'low', clear: 'high' } as const
        if (!saved.imported) {
          const imported = fields.parse({ system: legacy.systemNotifications, sound: sound[legacy.soundCues] })
          await storage.set({ ...saved, imported })
        }
        try {
          await theme.retire()
        } catch (cause) {
          // The theme is still editable. Read its latest values on retry.
          if (!saved.imported) await storage.set(saved)
          throw new HandoffError('Theme could not relinquish delivery', {cause})
        }
      }
      return resolve(storage.get())
    }),
    edit: (change: Change) => run(async () => {
      const saved = storage.get()
      const parsed = z.union([fields, rule]).parse(change)
      let updated: Profile
      if ('scope' in parsed) {
        const { scope, id, muted } = parsed
        if (scope === 'section') section.parse(id)
        const explicit = new Set<string>(saved[scope])
        if (muted) explicit.add(id)
        else explicit.delete(id)
        updated = schema.parse({ ...saved, [scope]: [...explicit] })
      } else updated = { ...saved, ...parsed }
      await storage.set(updated)
      return resolve(updated)
    }),
    close: () => tail,
  }
}
