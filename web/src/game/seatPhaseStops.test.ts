import { describe, expect, it } from 'vitest'
import { makeGameView, makePlayer } from '../__fixtures__/gameViews'
import { DEFAULT_PHASE_STOPS } from './phaseStops'
import {
  SEAT_STEPS,
  advanceSeatPhaseStops,
  computeDynamicPhaseStops,
  cycleSeatStopState,
  initSeatPhaseStops,
  toggleSeatStopInMap,
} from './seatPhaseStops'

const players4p = () => [
  makePlayer({ playerId: 'p-me', name: 'Me', controlled: true, isActive: true }),
  makePlayer({ playerId: 'p-opp1', name: 'Opp1' }),
  makePlayer({ playerId: 'p-opp2', name: 'Opp2' }),
  makePlayer({ playerId: 'p-opp3', name: 'Opp3' }),
]

describe('seatPhaseStops', () => {
  it('exposes the 9 Arena-style steps in turn order', () => {
    expect(SEAT_STEPS.map((s) => s.short)).toEqual(['UP', 'DR', 'M1', 'BC', 'AT', 'BL', 'CD', 'M2', 'ET'])
  })

  it('initializes from DEFAULT_PHASE_STOPS with own M1/M2 locked and each opponent ET locked', () => {
    const seats = initSeatPhaseStops(players4p(), DEFAULT_PHASE_STOPS)

    expect(seats['p-me']).toEqual({
      upkeep: 'off',
      draw: 'off',
      main1: 'locked',
      beginCombat: 'off',
      attackers: 'off',
      blockers: 'off',
      combatDamage: 'off',
      main2: 'locked',
      endStep: 'off',
    })

    for (const oppId of ['p-opp1', 'p-opp2', 'p-opp3']) {
      expect(seats[oppId]).toEqual({
        upkeep: 'off',
        draw: 'off',
        main1: 'off',
        beginCombat: 'off',
        attackers: 'off',
        blockers: 'off',
        combatDamage: 'off',
        main2: 'off',
        endStep: 'locked',
      })
    }
  })

  it('cycles off -> once -> locked -> off on clicks and locks directly on double-click', () => {
    expect(cycleSeatStopState('off')).toBe('once')
    expect(cycleSeatStopState('once')).toBe('locked')
    expect(cycleSeatStopState('locked')).toBe('off')

    const opp = { playerId: 'p-opp1', controlled: false }
    let seats = initSeatPhaseStops(players4p())

    seats = toggleSeatStopInMap(seats, opp, 'upkeep')
    expect(seats['p-opp1'].upkeep).toBe('once')

    seats = toggleSeatStopInMap(seats, opp, 'upkeep')
    expect(seats['p-opp1'].upkeep).toBe('locked')

    seats = toggleSeatStopInMap(seats, opp, 'upkeep')
    expect(seats['p-opp1'].upkeep).toBe('off')

    // Double-click locks straight from off without toggling through off->once->locked mismatch
    seats = toggleSeatStopInMap(seats, opp, 'draw', DEFAULT_PHASE_STOPS, true)
    expect(seats['p-opp1'].draw).toBe('locked')
  })

  it('auto-clears one-shot stops after their step completes on that player turn, leaving locked & future turns intact', () => {
    let seats = initSeatPhaseStops(players4p())
    seats = toggleSeatStopInMap(seats, { playerId: 'p-opp1', controlled: false }, 'upkeep') // once
    seats = toggleSeatStopInMap(seats, { playerId: 'p-opp1', controlled: false }, 'combatDamage') // once
    seats = toggleSeatStopInMap(seats, { playerId: 'p-opp2', controlled: false }, 'upkeep') // once on another opp

    const opp1Upkeep = makeGameView({ turn: 2, activePlayerId: 'p-opp1', step: 'UPKEEP', players: players4p() })
    const opp1Draw = makeGameView({ turn: 2, activePlayerId: 'p-opp1', step: 'DRAW', players: players4p() })
    const opp1FirstStrike = makeGameView({ turn: 2, activePlayerId: 'p-opp1', step: 'FIRST_COMBAT_DAMAGE', players: players4p() })
    const opp1CombatDamage = makeGameView({ turn: 2, activePlayerId: 'p-opp1', step: 'COMBAT_DAMAGE', players: players4p() })
    const opp1Main2 = makeGameView({ turn: 2, activePlayerId: 'p-opp1', step: 'POSTCOMBAT_MAIN', players: players4p() })

    // Passing UPKEEP -> DRAW clears Opp1's one-shot UPKEEP, preserves Opp1 locked ET and Opp2 once UPKEEP
    seats = advanceSeatPhaseStops(seats, opp1Upkeep, opp1Draw)
    expect(seats['p-opp1'].upkeep).toBe('off')
    expect(seats['p-opp1'].endStep).toBe('locked')
    expect(seats['p-opp2'].upkeep).toBe('once')

    // Transition FIRST_COMBAT_DAMAGE -> COMBAT_DAMAGE stays inside CD so once CD remains armed
    seats = advanceSeatPhaseStops(seats, opp1FirstStrike, opp1CombatDamage)
    expect(seats['p-opp1'].combatDamage).toBe('once')

    // Advancing past COMBAT_DAMAGE -> POSTCOMBAT_MAIN clears CD once stop
    seats = advanceSeatPhaseStops(seats, opp1CombatDamage, opp1Main2)
    expect(seats['p-opp1'].combatDamage).toBe('off')

    // Arming Opp1 UPKEEP once during Opp1's M2 is for Opp1's next turn: preserved when Opp2's turn starts
    seats = toggleSeatStopInMap(seats, { playerId: 'p-opp1', controlled: false }, 'upkeep')
    const opp2Upkeep = makeGameView({ turn: 3, activePlayerId: 'p-opp2', step: 'UPKEEP', players: players4p() })
    seats = advanceSeatPhaseStops(seats, opp1Main2, opp2Upkeep)
    expect(seats['p-opp1'].upkeep).toBe('once')
    expect(seats['p-opp2'].upkeep).toBe('once')

    // Opp2 UPKEEP -> PRECOMBAT_MAIN clears Opp2's UPKEEP while preserving Opp1's next-turn UPKEEP
    const opp2Main1 = makeGameView({ turn: 3, activePlayerId: 'p-opp2', step: 'PRECOMBAT_MAIN', players: players4p() })
    seats = advanceSeatPhaseStops(seats, opp2Upkeep, opp2Main1)
    expect(seats['p-opp2'].upkeep).toBe('off')
    expect(seats['p-opp1'].upkeep).toBe('once')
  })

  it('pre-arms next alive player UP/DR stops in clockwise XMage turn order once the current turn passes Draw, skipping eliminated seats', () => {
    // Server list [Me, Opp1, Opp2(out), Opp3] -> clockwise XMage turn order is Opp3 -> Opp2(out) -> Opp1 -> Me
    const players = [
      makePlayer({ playerId: 'p-me', name: 'Me', controlled: true }),
      makePlayer({ playerId: 'p-opp1', name: 'Opp1' }),
      makePlayer({ playerId: 'p-opp2', name: 'Opp2', hasLeft: true }),
      makePlayer({ playerId: 'p-opp3', name: 'Opp3', isActive: true }),
    ]
    let seats = initSeatPhaseStops(players)
    // Opp3 has UP/DR off; Opp1 (next alive after Opp3 in clockwise XMage order, skipping dead Opp2!) has UP once & DR locked
    seats = toggleSeatStopInMap(seats, players[1], 'upkeep') // once
    seats = toggleSeatStopInMap(seats, players[1], 'draw', DEFAULT_PHASE_STOPS, true) // locked

    // Before passing Draw (during Opp3's UPKEEP): opponentTurn keeps Opp3's UP/DR (both false)
    const beforeDraw = makeGameView({ turn: 4, activePlayerId: 'p-opp3', step: 'UPKEEP', players })
    const duringUpkeep = computeDynamicPhaseStops(beforeDraw, seats, DEFAULT_PHASE_STOPS)
    expect(duringUpkeep.opponentTurn.upkeep).toBe(false)
    expect(duringUpkeep.opponentTurn.draw).toBe(false)
    expect(duringUpkeep.opponentTurn.endStep).toBe(true)

    // After passing Draw (Opp3 in PRECOMBAT_MAIN): pre-arms Opp1's UP/DR so Upkeep cannot race!
    const afterDraw = makeGameView({ turn: 4, activePlayerId: 'p-opp3', step: 'PRECOMBAT_MAIN', players })
    const preArmed = computeDynamicPhaseStops(afterDraw, seats, DEFAULT_PHASE_STOPS)
    expect(preArmed.opponentTurn.upkeep).toBe(true)
    expect(preArmed.opponentTurn.draw).toBe(true)
    expect(preArmed.opponentTurn.endStep).toBe(true)

    // When Opp1 is active in POSTCOMBAT_MAIN, next alive in clockwise order is local player (Me): pre-arms yourTurn UP
    seats = toggleSeatStopInMap(seats, players[0], 'upkeep') // Me UP once
    const opp1Main2 = makeGameView({ turn: 5, activePlayerId: 'p-opp1', step: 'POSTCOMBAT_MAIN', players })
    const armMe = computeDynamicPhaseStops(opp1Main2, seats, DEFAULT_PHASE_STOPS)
    expect(armMe.yourTurn.upkeep).toBe(true)
    expect(armMe.yourTurn.main1).toBe(true)
    expect(armMe.yourTurn.main2).toBe(true)

    // When Me is active in POSTCOMBAT_MAIN, next alive in clockwise order is Opp3 (whose UP/DR are off)
    seats = toggleSeatStopInMap(seats, players[3], 'upkeep') // Opp3 UP once
    const meMain2 = makeGameView({ turn: 6, activePlayerId: 'p-me', step: 'POSTCOMBAT_MAIN', players })
    const armOpp3 = computeDynamicPhaseStops(meMain2, seats, DEFAULT_PHASE_STOPS)
    expect(armOpp3.opponentTurn.upkeep).toBe(true)
  })
})
