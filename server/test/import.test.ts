import { describe, expect, it } from 'vitest'
import { currentStay } from '../src/import/scoutstracker.js'
import { originOf } from '../src/import/events.js'

const stay = (section_id: number, status: 'active' | 'moved_up' | 'withdrawn', role = 'scout', left_on: string | null = null) =>
  ({ section_id, role, status, patrol_id: null, joined_on: null, left_on, position: section_id })

describe('where a member is now, from their stays', () => {
  it('is the current section, not the one they moved up from', () => {
    expect(currentStay([stay(2, 'moved_up', 'scout', '2025-06-30'), stay(3, 'active')])?.section_id).toBe(3)
  })
  it('is their own section before the one they help in as an under-18 Scouter, and before the Group', () => {
    expect(currentStay([stay(1, 'active', 'u18_scouter'), stay(4, 'active')])?.section_id).toBe(4)
    expect(currentStay([stay(6, 'active', 'other'), stay(2, 'active', 'scouter')])?.section_id).toBe(2)
  })
  it('is the last one left when none is current', () => {
    expect(currentStay([stay(1, 'moved_up', 'scout', '2019-06-30'), stay(2, 'withdrawn', 'scout', '2021-06-30')])?.section_id).toBe(2)
  })
})

describe('an event shared between sections', () => {
  it('goes by its id in the section that runs it', () => {
    expect(originOf({ outingid: 5, ismultiaccount: true, subscription: { outingkey: '0-1000000-4242-abc' } })).toBe('4242')
  })
  it("is the copy's own when it is not shared, or when the copy is the one that runs it", () => {
    expect(originOf({ outingid: 5 })).toBeNull()
    expect(originOf({ outingid: 5, ismultiaccount: true, subscription: { outingkey: '0-1000000-5-abc' } })).toBeNull()
  })
})
