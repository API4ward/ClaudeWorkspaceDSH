/** Composer `@` source offering the `@calc` mention that the Host calculator answers. */
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'

/** The mention spelling the Host matches in a user message. */
const MENTION = '@calc'
const NAME = 'calc'

/** Localized copy of the single picker row. */
export interface CalcMentionCopy {
  /** Row title. */
  label(): string
  /** Row description. */
  description(): string
}

/**
 * Build the `@` source listing one `@calc` row.
 * @param copy - localized row text, read on every query so a language switch applies at once.
 * @returns source whose pick replaces the typed `@…` token with `@calc `.
 */
export function createCalcMentionSource(copy: CalcMentionCopy): InputTriggerSource {
  return {
    trigger: '@',
    name: NAME,
    order: 3,
    showGroupTitle: false,
    candidates(_session, { query }) {
      const needle = query.trim().toLowerCase()
      const label = copy.label()
      const matches = needle === '' || NAME.startsWith(needle) || label.toLowerCase().includes(needle)
      return Promise.resolve(matches ? [{ name: NAME, label, description: copy.description(), value: MENTION }] : [])
    },
    onPick: ({ candidate }) => candidate.name === NAME ? { text: `${MENTION} ` } : undefined,
  }
}
