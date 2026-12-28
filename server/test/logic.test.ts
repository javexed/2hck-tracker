// The completion rules, without a database.
import { describe, expect, it } from 'vitest'
import { codes, evaluate, parse } from '../src/logic.js'
import { progressOf, tallyTotal, type Catalogue, type CatalogueBadge, type CatalogueRequirement } from '../src/progress.js'

const yes = (set: string[]) => (a: string) => set.includes(a)

describe('rules', () => {
  it('bind & tighter than |, and read groups', () => {
    expect(evaluate(parse('1&2|3')!, yes(['3']))).toBe(true)
    expect(evaluate(parse('1&(2|3)')!, yes(['3']))).toBe(false)
    expect(evaluate(parse('1&(2|3)')!, yes(['1', '3']))).toBe(true)
  })
  it('count "at least N of"', () => {
    const r = parse('(requirement:x.a|requirement:x.b|requirement:x.c){2}')!
    expect(evaluate(r, yes(['requirement:x.a']))).toBe(false)
    expect(evaluate(r, yes(['requirement:x.a', 'requirement:x.c']))).toBe(true)
  })
  it('keep bracketed atoms whole', () => {
    expect(parse('[[complete:week0]]')).toEqual({ atom: '[[complete:week0]]' })
    expect(parse('[complete:a]&[complete:b]')).toEqual({ all: [{ atom: '[complete:a]' }, { atom: '[complete:b]' }] })
  })
  it('name the codes a badge counts', () => {
    expect(codes(parse('A1&B2&(C1|C2)'))).toEqual(['A1', 'B2', 'C1', 'C2'])
    expect(codes(parse(''))).toEqual([])
  })
})

describe('tallies', () => {
  it('set replaces, add adds, in order', () => {
    expect(tallyTotal([{ kind: 'add', amount: '5' }, { kind: 'set', amount: '20' }, { kind: 'add', amount: '3.5' }])).toBe(23.5)
  })
})

function catalogue(badges: Partial<CatalogueBadge>[], reqs: Partial<CatalogueRequirement>[]): Catalogue {
  const b = badges.map((x) => ({ name: x.id!, short_name: x.id!, type: 'Award', oas_skill: null, oas_stage: null, logic: '', has_image: false, ...x }) as CatalogueBadge)
  const r = reqs.map((x) => ({ code: x.id!.split('.')[1]!, badge_id: x.id!.split('.')[0]!, counts: true, sub_logic: '', auto_logic: '', ...x }) as CatalogueRequirement)
  const byBadge = new Map<string, CatalogueRequirement[]>()
  for (const x of r) byBadge.set(x.badge_id, [...(byBadge.get(x.badge_id) ?? []), x])
  return { badges: new Map(b.map((x) => [x.id, x])), requirements: new Map(r.map((x) => [x.id, x])), byBadge }
}
const at = new Date('2026-01-01')
const mark = (requirement_id: string, state: 'done' | 'ready' = 'done') => ({ requirement_id, state, at, recorded_by: '', notes: '' })

describe('a member\'s progress', () => {
  const cat = catalogue(
    [
      { id: 'camp1', oas_skill: 'Camping Skills', oas_stage: 1, logic: '1&2' },
      { id: 'camp2', oas_skill: 'Camping Skills', oas_stage: 2, logic: '1' },
      { id: 'csa', logic: 'A1&B2&C3' },
    ],
    [
      { id: 'camp1.1' }, { id: 'camp1.2' }, { id: 'camp2.1' },
      { id: 'csa.A1', sub_logic: 'requirement:csa.A1a&requirement:csa.A1b' }, { id: 'csa.A1a' }, { id: 'csa.A1b' },
      { id: 'csa.B2', auto_logic: 'stagescount:2' }, { id: 'csa.C3', auto_logic: 'tally:csa.C3-30' },
    ],
  )
  it('completes a badge from signed-off requirements, and counts x of y', () => {
    const p = progressOf(cat, { marks: [mark('camp1.1'), mark('camp1.2', 'ready')], awards: [], tallies: [] })
    expect([p.badgeComplete('camp1'), p.count('camp1')]).toEqual([false, { done: 1, total: 2 }])
    const q = progressOf(cat, { marks: [mark('camp1.1'), mark('camp1.2')], awards: [], tallies: [] })
    expect(q.badgeComplete('camp1')).toBe(true)
  })
  it('meets requirements by their parts, stage counts and tallies', () => {
    const p = progressOf(cat, {
      marks: [mark('csa.A1a'), mark('csa.A1b'), mark('camp1.1'), mark('camp1.2')],
      awards: [{ badge_id: 'camp2', at, recorded_by: '', notes: '' }],
      tallies: [{ requirement_id: 'csa.C3', kind: 'add', amount: '18', at, recorded_by: '', notes: '' }, { requirement_id: 'csa.C3', kind: 'add', amount: '12', at, recorded_by: '', notes: '' }],
    })
    expect([p.requirementDone('csa.A1'), p.stagesComplete(), p.requirementDone('csa.B2'), p.tally('csa.C3'), p.badgeComplete('csa')]).toEqual([true, 2, true, 30, true])
  })
  it('does not loop on a rule that names itself', () => {
    const loop = catalogue([{ id: 'x', logic: '1' }], [{ id: 'x.1', auto_logic: 'requirement:x.1' }])
    expect(progressOf(loop, { marks: [], awards: [], tallies: [] }).badgeComplete('x')).toBe(false)
  })
})
