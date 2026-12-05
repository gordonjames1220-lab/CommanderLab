import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import GameBoard from './GameBoard'
import { makeGameView, makePlayer } from '../__fixtures__/gameViews'
import { reset } from '../state/store'

describe('GameBoard 2-player phase stop bars', () => {
  beforeEach(() => {
    reset()
  })

  afterEach(cleanup)

  it('renders per-seat phase stop bars on both opponent and self bars in 2-player view', () => {
    const me = makePlayer({ playerId: 'p-me', name: 'Alice', controlled: true, isActive: true })
    const opp = makePlayer({ playerId: 'p-opp', name: 'Bob', controlled: false })
    const game = makeGameView({ activePlayerId: 'p-me', step: 'PRECOMBAT_MAIN', players: [me, opp] })

    const { getByTestId } = render(<GameBoard game={game} />)

    expect(getByTestId('seat-phase-stops-p-opp')).toBeTruthy()
    expect(getByTestId('seat-phase-stops-p-me')).toBeTruthy()
    expect(getByTestId('seat-stop-p-me-main1').getAttribute('data-stop-state')).toBe('locked')
    expect(getByTestId('seat-stop-p-me-main2').getAttribute('data-stop-state')).toBe('locked')
    expect(getByTestId('seat-stop-p-opp-endStep').getAttribute('data-stop-state')).toBe('locked')
  })
})
