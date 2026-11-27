import { describe, expect, it } from 'vitest'
import { DEFAULT_PHASE_STOPS, PHASES, clonePhaseStops, mergePhaseStops, togglePhaseStop } from './phaseStops'

describe('phaseStops', () => {
  it('defaults to fast tabletop stops (M1 and M2 on your turn, ET on opponent turn)', () => {
    expect(PHASES).toHaveLength(7)
    expect(DEFAULT_PHASE_STOPS).toEqual({
      yourTurn: {
        upkeep: false,
        draw: false,
        main1: true,
        beginCombat: false,
        endCombat: false,
        main2: true,
        endStep: false,
      },
      opponentTurn: {
        upkeep: false,
        draw: false,
        main1: false,
        beginCombat: false,
        endCombat: false,
        main2: false,
        endStep: true,
      },
    })
  })

  it('toggles a single stop without touching the rest', () => {
    const next = togglePhaseStop(DEFAULT_PHASE_STOPS, 'yourTurn', 'main1')
    expect(next.yourTurn.main1).toBe(false)
    expect(next.opponentTurn.main1).toBe(false)
    expect(next.opponentTurn.endStep).toBe(true)
    expect(DEFAULT_PHASE_STOPS.yourTurn.main1).toBe(true)
  })

  it('clones independently', () => {
    const copy = clonePhaseStops(DEFAULT_PHASE_STOPS)
    copy.opponentTurn.endStep = false
    expect(DEFAULT_PHASE_STOPS.opponentTurn.endStep).toBe(true)
  })

  it('merges stored values over the fast tabletop default', () => {
    const merged = mergePhaseStops({ yourTurn: { main1: false }, opponentTurn: { upkeep: true, endStep: false, bogus: true } })
    expect(merged.yourTurn.main1).toBe(false)
    expect(merged.yourTurn.main2).toBe(true)
    expect(merged.yourTurn.upkeep).toBe(false)
    expect(merged.opponentTurn.upkeep).toBe(true)
    expect(merged.opponentTurn.endStep).toBe(false)
    expect(merged.opponentTurn.main1).toBe(false)
    expect((merged.opponentTurn as Record<string, boolean>).bogus).toBeUndefined()
  })

  it('falls back to defaults for null, garbage and corrupt shapes', () => {
    for (const bad of [null, undefined, 42, 'x', [], { yourTurn: null }, { yourTurn: { upkeep: 'yes' } }]) {
      expect(mergePhaseStops(bad)).toEqual(DEFAULT_PHASE_STOPS)
    }
  })
})
