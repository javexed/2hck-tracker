// The catalogue's completion rules, as ScoutsTracker writes them:
//   1&2&(3|4)                          a badge's own requirement codes
//   requirement:campingskills3.4a      another requirement is done
//   (requirement:a|requirement:b|…){2} at least 2 of them
//   tally:chiefscoutsawardcp.C3-30     that tally has reached 30
//   stagescount:18                     18 OAS stages complete
//   [complete:x] or [[complete:x]]     badge x complete
// & binds tighter than |. Anything else (leader training checks, SDG project
// counts, notes) is never met by itself: a leader signs those off.

export type Rule =
  | { all: Rule[] }
  | { any: Rule[] }
  | { atLeast: number; of: Rule[] }
  | { atom: string }

export function parse(text: string): Rule | null {
  const tokens = text.match(/\[\[?[^\]]*\]?\]|\{\d+\}|[&|()]|[^&|(){}[\]]+/g)?.map((t) => t.trim()).filter(Boolean) ?? []
  let i = 0
  const peek = () => tokens[i]
  function any(): Rule {
    const parts = [all()]
    while (peek() === '|') {
      i++
      parts.push(all())
    }
    return parts.length === 1 ? parts[0]! : { any: parts }
  }
  function all(): Rule {
    const parts = [factor()]
    while (peek() === '&') {
      i++
      parts.push(factor())
    }
    return parts.length === 1 ? parts[0]! : { all: parts }
  }
  function factor(): Rule {
    const t = tokens[i++]
    if (t === '(') {
      const inner = any()
      if (peek() === ')') i++
      const n = /^\{(\d+)\}$/.exec(peek() ?? '')
      if (n) {
        i++
        return { atLeast: Number(n[1]), of: 'any' in inner ? inner.any : [inner] }
      }
      return inner
    }
    return { atom: t ?? '' }
  }
  if (!tokens.length) return null
  return any()
}

export function evaluate(rule: Rule, atom: (a: string) => boolean): boolean {
  if ('all' in rule) return rule.all.every((r) => evaluate(r, atom))
  if ('any' in rule) return rule.any.some((r) => evaluate(r, atom))
  if ('atLeast' in rule) return rule.of.filter((r) => evaluate(r, atom)).length >= rule.atLeast
  return atom(rule.atom)
}

/** The codes a badge's rule names (1&2&3 → 1, 2, 3): what "x of y" counts. */
export function codes(rule: Rule | null): string[] {
  if (!rule) return []
  if ('atom' in rule) return /^[A-Za-z]?\d+[a-z]?$/.test(rule.atom) ? [rule.atom] : []
  return [...new Set(('all' in rule ? rule.all : 'any' in rule ? rule.any : rule.of).flatMap(codes))]
}
