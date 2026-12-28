// "Are you sure?" in the tracker's own look, in place of the browser's box:
//   if (await ask({ title: 'Remove the tent?', body: 'It comes off the gear list.', yes: 'Remove', danger: true })) ...
// UiConfirmHost (in App.vue) shows it.
import { reactive } from 'vue'

export interface Question { title: string; body?: string; yes?: string; no?: string; danger?: boolean }
export const asking = reactive<{ question: Question | null; answer: ((yes: boolean) => void) | null }>({ question: null, answer: null })

export function ask(question: Question): Promise<boolean> {
  asking.answer?.(false)
  return new Promise((resolve) => {
    asking.question = question
    asking.answer = (yes) => { asking.question = null; asking.answer = null; resolve(yes) }
  })
}
