import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SeatPhaseStopBar from './SeatPhaseStopBar'
import { makeGameView, makePlayer } from '../__fixtures__/gameViews'
import { getState, reset, setState } from '../state/store'
import * as cmds from '../net/commands'

vi.mock('../net/commands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../net/commands')>()),
  updatePreferences: vi.fn().mockResolvedValue({ ok: true }),
}))

describe('SeatPhaseStopBar', () => {
  beforeEach(() => {
    reset()
    vi.clearAllMocks()
  })

  afterEach(cleanup)

  it('initializes opponent defaults with ET locked and local defaults with M1/M2 locked', () => {
    const opp = makePlayer({ playerId: 'p-opp', name: 'Bob', controlled: false })
    const me = makePlayer({ playerId: 'p-me', name: 'Alice', controlled: true })

    const oppView = render(<SeatPhaseStopBar player={opp} compact />)
    expect(oppView.getAllByRole('button')).toHaveLength(9)
    expect(oppView.getByTestId('seat-stop-p-opp-endStep').getAttribute('data-stop-state')).toBe('locked')
    expect(oppView.getByTestId('seat-stop-p-opp-upkeep').getAttribute('data-stop-state')).toBe('off')
    expect(oppView.getByTestId('seat-stop-p-opp-main1').getAttribute('data-stop-state')).toBe('off')
    oppView.unmount()

    const meView = render(<SeatPhaseStopBar player={me} />)
    expect(meView.getByTestId('seat-stop-p-me-main1').getAttribute('data-stop-state')).toBe('locked')
    expect(meView.getByTestId('seat-stop-p-me-main2').getAttribute('data-stop-state')).toBe('locked')
    expect(meView.getByTestId('seat-stop-p-me-endStep').getAttribute('data-stop-state')).toBe('off')
  })

  it('cycles off -> once (hollow cyan) -> locked (solid) -> off on clicks and locks on double-click', () => {
    const opp = makePlayer({ playerId: 'p-opp', name: 'Bob', controlled: false })
    const me = makePlayer({ playerId: 'p-me', name: 'Alice', controlled: true })
    setState({
      phase: 'game',
      gameId: 'g-seat-ui',
      game: makeGameView({ activePlayerId: 'p-opp', step: 'PRECOMBAT_MAIN', players: [me, opp] }),
    })

    const onParentClick = vi.fn()
    const { getByTestId } = render(
      <div onClick={onParentClick}>
        <SeatPhaseStopBar player={opp} compact />
      </div>,
    )

    const upkeepBtn = getByTestId('seat-stop-p-opp-upkeep')
    expect(upkeepBtn.getAttribute('data-stop-state')).toBe('off')
    expect(upkeepBtn.className).toContain('seat-stop-btn--off')

    // 1st click -> once (hollow cyan ring)
    fireEvent.click(upkeepBtn)
    expect(upkeepBtn.getAttribute('data-stop-state')).toBe('once')
    expect(upkeepBtn.className).toContain('seat-stop-btn--once')
    expect(onParentClick).not.toHaveBeenCalled()
    expect(getState().seatPhaseStops['p-opp'].upkeep).toBe('once')
    expect(cmds.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({
      phases: expect.objectContaining({
        opponentTurn: expect.objectContaining({ upkeep: true, endStep: true }),
      }),
    }))

    // 2nd click -> locked
    fireEvent.click(upkeepBtn)
    expect(upkeepBtn.getAttribute('data-stop-state')).toBe('locked')
    expect(upkeepBtn.className).toContain('seat-stop-btn--locked')

    // 3rd click -> off
    fireEvent.click(upkeepBtn)
    expect(upkeepBtn.getAttribute('data-stop-state')).toBe('off')
    expect(upkeepBtn.className).toContain('seat-stop-btn--off')

    // Double-click from off -> locked
    const drawBtn = getByTestId('seat-stop-p-opp-draw')
    fireEvent.doubleClick(drawBtn)
    expect(drawBtn.getAttribute('data-stop-state')).toBe('locked')
    expect(drawBtn.className).toContain('seat-stop-btn--locked')
  })

  it('keeps static styling with zero animations or transitions for html.fx-off compliance', () => {
    const css = readFileSync(join(process.cwd(), 'src/game/SeatPhaseStopBar.css'), 'utf8')
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of stripped.matchAll(/\banimation\s*:\s*([^;]+);/g)) {
      expect(m[1].trim()).toBe('none')
    }
    for (const m of stripped.matchAll(/\btransition\s*:\s*([^;]+);/g)) {
      expect(m[1].trim()).toBe('none')
    }
    expect(css).toContain('html.fx-off')
  })
})
