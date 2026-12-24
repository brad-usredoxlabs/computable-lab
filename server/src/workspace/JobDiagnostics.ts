import { canInspectPrompts, withInferenceDiagnostics } from '../ai/inferenceDiagnostics.js'
import type { PromptFrame } from '../ai/promptInspection.js'

type Entry = { actor: string; output: string; prompts: PromptFrame[]; sources: string[]; expiry?: NodeJS.Timeout }

// Keep traces out of database rows, task results, search and exports. Discard entire
// inactive jobs under pressure rather than trimming the beginning of a stream.
export class JobDiagnostics {
  private entries = new Map<string, Entry>()
  async run<T>(actor: string, id: string, attempt: number, sources: string[], work: () => Promise<T>) {
    const prior = this.entries.get(id)
    const entry: Entry = prior?.actor === actor ? prior : { actor, output: '', prompts: [], sources }
    clearTimeout(entry.expiry)
    delete entry.expiry
    this.entries.delete(id)
    this.entries.set(id, entry)
    if (this.entries.size > 24) {
      for (const [key, value] of this.entries)
        if (value.expiry) {
          clearTimeout(value.expiry)
          this.entries.delete(key)
          break
        }
    }
    try {
      return await withInferenceDiagnostics(
        {
          onLocalModelOutput(text) {
            entry.output += text
          },
          ...(canInspectPrompts(actor)
            ? {
                onPromptInspection(frame: PromptFrame) {
                  entry.prompts.push(frame)
                },
              }
            : {}),
        },
        'Job ' + id + ' · attempt ' + attempt,
        work,
      )
    } finally {
      entry.expiry = setTimeout(() => this.entries.delete(id), 20 * 60_000)
      entry.expiry.unref()
    }
  }
  get(actor: string, id: string) {
    const entry = this.entries.get(id)
    return entry?.actor === actor ? entry : undefined
  }
  clear() {
    for (const entry of this.entries.values()) clearTimeout(entry.expiry)
    this.entries.clear()
  }
}
