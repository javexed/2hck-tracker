// "Are you sure?" in the tracker's own look, in place of the browser's box:
//   if (await ask({ title: 'Remove the tent?', body: 'It comes off the gear list.', yes: 'Remove', danger: true })) ...
// UiConfirmHost (in App.vue) shows it.
import { reactive } from 'vue'

export interface Question { title: string; body?: string; yes?: string; no?: string; danger?: boolean; /** A line to type, with its label. */ input?: string }
export const asking = reactive<{ question: Question | null; answer: ((yes: boolean) => void) | null; typed: string }>({ question: null, answer: null, typed: '' })

export function ask(question: Question): Promise<boolean> {
  asking.answer?.(false)
  return new Promise((resolve) => {
    asking.question = question
    asking.answer = (yes) => { asking.question = null; asking.answer = null; resolve(yes) }
  })
}

/** A question answered with a line of text: what was typed, or null when given up. */
export async function askText(question: Question & { input: string }): Promise<string | null> {
  asking.typed = ''
  return (await ask(question)) && asking.typed.trim() ? asking.typed.trim() : null
}
