// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import ActionButton from './ActionButton'
import { makeGameView, makePlayer } from '../__fixtures__/gameViews'
import { setLanguage } from '../i18n'
import { reset, setState } from '../state/store'
import { initSeatPhaseStops, toggleSeatStopInMap } from './seatPhaseStops'
import type { FeedbackPrompt } from './feedback'

const SIM_NAME = 'sim-000040'

const alice = (hasPriority: boolean) =>
  makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, hasPriority })
const sim = (hasPriority: boolean) =>
  makePlayer({ playerId: 'p2', name: SIM_NAME, hasPriority })

function renderButton(game: ReturnType<typeof makeGameView>, canPass: boolean) {
  return render(
    <ActionButton
      game={game}
      feedback={null}
      gameId="g-1"
      canPass={canPass}
      onPass={vi.fn()}
      onSkip={vi.fn()}
    />,
  )
}

describe('ActionButton con prioridad controlada', () => {
  beforeEach(() => {
    reset()
    setLanguage('en')
  })
  afterEach(() => {
    cleanup()
  })

  it('habilita el paso y muestra "You control <name>\'s turn"', () => {
    const game = makeGameView({
      players: [alice(false), sim(true)],
      opponentHands: { [SIM_NAME]: { 'oh-1': { id: 'oh-1', name: 'Lightning Bolt' } } },
      activePlayerName: SIM_NAME,
      priorityPlayerName: SIM_NAME,
    })
    const { getByRole, getByText } = renderButton(game, true)
    const btn = getByRole('button', { name: /Pass Priority/ }) as HTMLButtonElement
    expect(btn.disabled).toBe(false)
    expect(getByText("You control sim-000040's turn")).not.toBeNull()
  })

  it('without control, foreign priority shows who we are waiting for', () => {
    const game = makeGameView({
      players: [alice(false), sim(true)],
      activePlayerName: SIM_NAME,
      priorityPlayerName: SIM_NAME,
    })
    const { getByRole, getByTestId } = renderButton(game, false)
    const btn = getByRole('button', { name: new RegExp(`Waiting for ${SIM_NAME}`) }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(getByTestId('waiting-clock').textContent).toContain('thinking 0:00')
  })

  it('con mi propia prioridad no aparece el sublabel de control', () => {
    const game = makeGameView({
      players: [alice(true), sim(false)],
      opponentHands: { [SIM_NAME]: { 'oh-1': { id: 'oh-1', name: 'Lightning Bolt' } } },
      activePlayerName: 'Alice',
      priorityPlayerName: 'Alice',
    })
    const { queryByText, getByRole } = renderButton(game, true)
    expect(getByRole('button', { name: /Pass Priority/ })).not.toBeNull()
    expect(queryByText(/You control/)).toBeNull()
  })

  it('CMB-11: a combat attack window labels the confirm button from the prompt flag, not the translated title', () => {
    const game = makeGameView({ players: [alice(true), sim(false)] })
    const feedback: FeedbackPrompt = {
      method: 'GAME_SELECT',
      gameId: 'g-1',
      title: 'Déclaration des attaquants',
      message: 'Declare attackers',
      mode: 'combat',
      options: [],
      min: 0,
      max: 0,
      required: true,
      isDeclaringAttackers: true,
    }
    const { getByRole, queryByRole } = render(
      <ActionButton
        game={game}
        feedback={feedback}
        gameId="g-1"
        canPass
        onPass={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(getByRole('button', { name: /Confirm Attackers/ })).not.toBeNull()
    expect(queryByRole('button', { name: /Confirm Blockers/ })).toBeNull()
  })

  it('hidePassMenu keeps the primary Pass button clean without the split toggle chevron', () => {
    const game = makeGameView({ players: [alice(true), sim(false)] })
    const { queryByTestId, getByRole } = render(
      <ActionButton
        game={game}
        feedback={null}
        gameId="g-1"
        canPass
        onPass={vi.fn()}
        onSkip={vi.fn()}
        hidePassMenu
      />,
    )
    expect(getByRole('button', { name: /Pass Priority/ })).not.toBeNull()
    expect(queryByTestId('pass-split-toggle')).toBeNull()
  })

  it('shows clear pass target status and tooltip reflecting once/locked seat stops and active skips', () => {
    const players = [alice(true), sim(false)]
    let seatStops = initSeatPhaseStops(players)
    seatStops = toggleSeatStopInMap(seatStops, players[0], 'beginCombat') // Alice BC once
    setState({ seatPhaseStops: seatStops })

    const game = makeGameView({
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: true, hasPriority: true }),
        makePlayer({ playerId: 'p2', name: SIM_NAME }),
      ],
      activePlayerId: 'p1',
      step: 'PRECOMBAT_MAIN',
    })

    const { getByTestId, getByRole, rerender } = render(
      <ActionButton game={game} feedback={null} gameId="g-1" canPass onPass={vi.fn()} onSkip={vi.fn()} />,
    )
    expect(getByTestId('action-pass-target').textContent).toBe('Next: Alice BC (once)')
    expect(getByRole('button', { name: /Pass Priority/ }).getAttribute('title')).toContain('Alice BC (once)')

    // Active skip shows interception target when an earlier stop is armed
    const skippingGame = makeGameView({
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: true, hasPriority: true, passedTurn: true }),
        makePlayer({ playerId: 'p2', name: SIM_NAME }),
      ],
      activePlayerId: 'p1',
      step: 'PRECOMBAT_MAIN',
    })
    rerender(
      <ActionButton game={skippingGame} feedback={null} gameId="g-1" canPass onPass={vi.fn()} onSkip={vi.fn()} />,
    )
    expect(getByTestId('action-pass-target').textContent).toBe('Stops at Alice BC (once)')
    expect(getByRole('button', { name: /Pass Priority/ }).getAttribute('title')).toContain('will stop at Alice BC (once)')
  })

  it('layers Resolve/Action dock above expanding/hovering lands while keeping the divider menu above the dock', () => {
    const zIndexOf = (css: string, selectorRe: RegExp): number => {
      const m = selectorRe.exec(css)
      expect(m).not.toBeNull()
      const z = /z-index:\s*(\d+)/.exec(m![0])
      expect(z).not.toBeNull()
      return Number(z![1])
    }
    const dockCss = readFileSync(join(process.cwd(), 'src/game/GameDock.css'), 'utf8')
    const actionCss = readFileSync(join(process.cwd(), 'src/game/ActionButton.css'), 'utf8')
    const boardZoneCss = readFileSync(join(process.cwd(), 'src/board/BoardZone.css'), 'utf8')
    const cardSlotCss = readFileSync(join(process.cwd(), 'src/board/CardSlot.css'), 'utf8')
    const shellCss = readFileSync(join(process.cwd(), 'src/board/BoardShell.css'), 'utf8')
    const podDockCss = readFileSync(join(process.cwd(), 'src/game/PodRightDock.css'), 'utf8')

    const dockZ = zIndexOf(dockCss, /\.game-dock\s*\{[^}]*\}/)
    const actionZ = zIndexOf(actionCss, /\.action-button-container\s*\{[^}]*\}/)
    const podDockZ = zIndexOf(podDockCss, /\.pod-right-dock\s*\{[^}]*\}/)
    const landSpreadZ = zIndexOf(boardZoneCss, /\.stack-group\[data-spread\]\s*\{[^}]*\}/)
    const cardHoverZ = zIndexOf(cardSlotCss, /\.card-slot\.clickable:hover\s*\{[^}]*\}/)
    const dividerStripZ = zIndexOf(shellCss, /\.board-shell-divider\.has-strip\s*\{[^}]*\}/)

    expect(dockZ).toBeGreaterThan(landSpreadZ)
    expect(dockZ).toBeGreaterThan(cardHoverZ)
    expect(actionZ).toBeGreaterThan(landSpreadZ)
    expect(podDockZ).toBeGreaterThan(landSpreadZ)
    expect(dividerStripZ).toBeGreaterThan(dockZ)
  })

  it('shows Pass until affected sublabel when passUntilAffected is active', () => {
    setState({ passUntilAffected: true })
    const game = makeGameView({
      players: [alice(true), sim(false)],
      activePlayerId: 'p2',
      step: 'PRECOMBAT_MAIN',
    })
    const { container } = render(
      <ActionButton game={game} feedback={null} gameId="g-1" canPass onPass={vi.fn()} onSkip={vi.fn()} />,
    )
    expect(container.querySelector('.big-action-split.has-skip')).not.toBeNull()
    expect(container.querySelector('.action-btn-sublabel')?.textContent).toContain('Pass until affected')
  })
})
