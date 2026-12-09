import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as cmds from '../net/commands'
import GameScreen from './GameScreen'
import { getState, initialState, setState } from '../state/state'
import { handleMessage } from '../state/store'
import { setLanguage } from '../i18n'
import { resetGameEventOrder } from '../state/gameUtils'
import { makeCard, makeGameView, makePlayer, playerGameView, spectatorGameView } from '../__fixtures__/gameViews'
import type { GameView } from '../net/types'

function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => Array.from(m.keys())[i] ?? null,
    removeItem: (k) => { m.delete(k) },
    setItem: (k, v) => { m.set(k, String(v)) },
  }
}

function show(extra: Record<string, unknown> = {}) {
  setState({
    ...initialState,
    settings: { ...initialState.settings, gameUi: 'v1' },
    conn: { serverHost: 'localhost', port: 17171, username: 'tester', wsHost: 'localhost', proxyPort: 8787 },
    gameId: 'game-1',
    game: playerGameView,
    myPlayerId: playerGameView.myPlayerId,
    ...extra,
  } as never)
  return render(<GameScreen />)
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' })))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setState({ ...initialState } as never)
})

describe('GameScreen', () => {
  it('paints the board for a player view without throwing', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = show()
    expect(container.querySelector('.game')).not.toBeNull()
    expect(container.querySelector('[data-testid="game-board"]')).not.toBeNull()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('renders a spectator view', () => {
    const { container } = show({ game: spectatorGameView, myPlayerId: null })
    expect(container.querySelector('.game')).not.toBeNull()
  })

  it('renders nothing playable without a game and does not crash', () => {
    expect(() => show({ game: null })).not.toThrow()
  })

  function fourPlayerArena(): GameView {
    return {
      ...playerGameView,
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, life: 40, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', life: 40, commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', life: 40, commandList: [] }),
        makePlayer({ playerId: 'p4', name: 'Dave', life: 40, commandList: [] }),
      ],
    }
  }

  it('BRD-6: the switch on with two live opponents draws the main board instead of the opponents\' row', () => {
    const { container } = show({
      game: fourPlayerArena(),
      myPlayerId: 'p1',
      settings: { ...initialState.settings, gameUi: 'v1', boardLayout: 'arena', boardSpotlight: true },
    })
    expect(container.querySelector('[data-testid="spotlight-board"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="spotlight-panel"]')).not.toBeNull()
    expect(container.querySelector('.arena-opp-row')).toBeNull()
  })

  it('BRD-6: a spectator with the switch on watching four players gets the main board', () => {
    const watched = {
      ...fourPlayerArena(),
      myPlayerId: null,
      players: fourPlayerArena().players!.map((p) => ({ ...p, controlled: false })),
    } as GameView
    const { container } = show({
      game: watched,
      myPlayerId: null,
      settings: { ...initialState.settings, gameUi: 'v1', boardLayout: 'arena', boardSpotlight: true },
    })
    expect(container.querySelector('[data-testid="spotlight-board"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="spotlight-main"]')?.getAttribute('data-main-seat')).toBe('p4')
    expect(container.querySelector('[data-testid="hand-bar"]')).toBeNull()
  })

  function duel(): GameView {
    return { ...fourPlayerArena(), players: fourPlayerArena().players!.slice(0, 2) }
  }

  const spotlightSettings = (gameUi: 'v1' | 'v2', boardSpotlight = true) =>
    ({ ...initialState.settings, gameUi, boardLayout: 'arena', boardSpotlight }) as typeof initialState.settings

  it.each(['v1', 'v2'] as const)('BRD-6: in a duel the switch on keeps the main board with the opponent in the panel (%s)', (gameUi) => {
    const { container } = show({ game: duel(), myPlayerId: 'p1', settings: spotlightSettings(gameUi) })
    expect(container.querySelector('[data-testid="spotlight-main"]')?.getAttribute('data-main-seat')).toBe('p1')
    expect(container.querySelector('[data-testid="spotlight-copy-p2"]')).not.toBeNull()
  })

  it('BRD-6: in a duel with the switch off the Arena preference stays the Standard duel board', () => {
    const { container } = show({ game: duel(), myPlayerId: 'p1', settings: spotlightSettings('v1', false) })
    expect(container.querySelector('[data-testid="spotlight-board"]')).toBeNull()
    expect(container.querySelector('[data-testid="game-board"]')).not.toBeNull()
  })

  it('BRD-6: a spectator watching a duel with the switch on gets the main board', () => {
    const watched = { ...duel(), myPlayerId: null, players: duel().players!.map((p) => ({ ...p, controlled: false })) } as GameView
    const { container } = show({ game: watched, myPlayerId: null, settings: spotlightSettings('v1') })
    expect(container.querySelector('[data-testid="spotlight-main"]')?.getAttribute('data-main-seat')).toBe('p2')
    expect(container.querySelector('[data-testid="spotlight-copy-p1"]')).not.toBeNull()
  })

  it('BRD-6: when two players are left in a pod the main board stays, with the live opponent as a copy and the others folded', () => {
    const game = fourPlayerArena()
    const twoLeft = { ...game, players: game.players!.map((p) => (p.playerId === 'p3' || p.playerId === 'p4' ? { ...p, hasLeft: true, life: 0 } : p)) }
    const { container } = show({ game: twoLeft, myPlayerId: 'p1', settings: spotlightSettings('v2') })
    expect(container.querySelector('[data-testid="spotlight-copy-p2"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="spotlight-copy-p3"]')).toBeNull()
    expect(container.querySelector('[data-testid="spotlight-copy-p4"]')).toBeNull()
    expect(container.querySelector('[data-testid="spotlight-head-p3"]')?.classList.contains('is-out')).toBe(true)
    expect(container.querySelector('[data-testid="spotlight-head-p4"]')?.classList.contains('is-out')).toBe(true)
  })

  it('BRD-6: with the switch off the opponents\' row stays', () => {
    const { container } = show({
      game: fourPlayerArena(),
      myPlayerId: 'p1',
      settings: { ...initialState.settings, gameUi: 'v1', boardLayout: 'arena', boardSpotlight: false },
    })
    expect(container.querySelector('[data-testid="spotlight-board"]')).toBeNull()
    expect(container.querySelector('.arena-opp-row')).not.toBeNull()
  })

  it('applies the inverse of the UI scale so the board is not zoomed twice', () => {
    const { container } = show({ settings: { ...initialState.settings, uiScale: 1.3 } })
    const root = container.querySelector<HTMLElement>('.game')!
    expect(parseFloat(root.style.zoom)).toBeCloseTo(1 / 1.3, 2)
  })

  it('adds turn-glow only when the turn number changes', async () => {
    const { container } = show()
    const turn = container.querySelector<HTMLElement>('.game-turn')!
    expect(turn.classList.contains('turn-glow')).toBe(false)

    await act(async () => {
      setState({ game: { ...playerGameView, turn: 2 } } as never)
    })
    expect(turn.classList.contains('turn-glow')).toBe(true)

    await act(async () => {
      turn.dispatchEvent(new Event('animationend', { bubbles: true }))
    })
    expect(turn.classList.contains('turn-glow')).toBe(false)

    await act(async () => {
      setState({ game: { ...playerGameView, turn: 2, life: 19 } } as never)
    })
    expect(turn.classList.contains('turn-glow')).toBe(false)
  })

  it('glows the v2 top-bar turn number when the turn changes', async () => {
    const { container } = show({ settings: { ...initialState.settings, gameUi: 'v2' } })
    const turn = container.querySelector<HTMLElement>('.game-topbar-turn-num')!
    expect(turn.classList.contains('turn-glow')).toBe(false)

    await act(async () => {
      setState({ game: { ...playerGameView, turn: 2 } } as never)
    })
    expect(turn.classList.contains('turn-glow')).toBe(true)
  })

  it('survives a stream of view updates', async () => {
    show()
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        setState({ game: { ...playerGameView, turn: i + 1 } } as never)
      })
    }
    expect(document.querySelector('.game')).not.toBeNull()
  })

  it('uses PodBoard by default for 3-player and 4-player games and GameBoard for 2-player games', () => {
    const twoPlayer = show({ game: duel(), myPlayerId: 'p1', settings: { ...initialState.settings } })
    expect(twoPlayer.container.querySelector('[data-testid="game-board"]')).not.toBeNull()
    expect(twoPlayer.container.querySelector('[data-testid="pod-board"]')).toBeNull()
    twoPlayer.unmount()

    const threePlayerGame: GameView = {
      ...fourPlayerArena(),
      players: fourPlayerArena().players!.slice(0, 3),
    }
    const threePlayer = show({ game: threePlayerGame, myPlayerId: 'p1', settings: { ...initialState.settings } })
    expect(threePlayer.container.querySelector('[data-testid="pod-board"]')).not.toBeNull()
    expect(threePlayer.container.querySelector('[data-testid="arena-board"]')).toBeNull()
    threePlayer.unmount()

    const fourPlayer = show({ game: fourPlayerArena(), myPlayerId: 'p1', settings: { ...initialState.settings } })
    expect(fourPlayer.container.querySelector('[data-testid="pod-board"]')).not.toBeNull()
    expect(fourPlayer.container.querySelector('[data-testid="arena-board"]')).toBeNull()
  })

  it('docks Stack and collapsible Game Log in a static right-side panel outside Pod quadrants with L hotkey', async () => {
    const spell = { id: 's-bolt', name: 'Lightning Bolt', cardTypes: ['INSTANT'], manaValue: 1 }
    const withStack = { ...fourPlayerArena(), stack: { 's-bolt': spell } }
    const { container, getByTestId, queryByTestId } = show({
      game: withStack,
      myPlayerId: 'p1',
      settings: { ...initialState.settings },
      log: [{ id: 1, time: 1_700_000_000_000, text: 'Alice casts Lightning Bolt', from: 'game', channel: 'game' }],
    })

    // Right dock sits in .game-body alongside .board-wrap (outside Pod quadrants)
    const body = container.querySelector('.game-body')!
    expect(body.classList.contains('has-pod-dock')).toBe(true)
    const boardWrap = body.querySelector('.board-wrap')!
    const dock = getByTestId('pod-right-dock')
    expect(boardWrap.contains(dock)).toBe(false)
    expect(body.contains(dock)).toBe(true)

    // Stack appears docked without opening a floating GameDrawer over quadrants
    expect(queryByTestId('game-drawer')).toBeNull()
    expect(queryByTestId('drawer-tab-stack')).toBeNull()
    expect(queryByTestId('drawer-tab-log')).toBeNull()
    expect(getByTestId('pod-stack-panel').textContent).toContain('Lightning Bolt')

    // Log starts collapsed in the far-right rail
    expect(queryByTestId('pod-log-panel')).toBeNull()
    expect(getByTestId('pod-log-toggle').getAttribute('aria-expanded')).toBe('false')

    // Clicking the rail button opens ActionFeed inside pod-log-panel
    fireEvent.click(getByTestId('pod-log-toggle'))
    expect(getByTestId('pod-log-panel').textContent).toContain('Lightning Bolt')
    expect(getByTestId('pod-log-toggle').getAttribute('aria-expanded')).toBe('true')

    // L hotkey toggles the log panel (and ignores repeats)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', repeat: true, bubbles: true }))
    })
    expect(queryByTestId('pod-log-panel')).not.toBeNull()

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }))
    })
    expect(queryByTestId('pod-log-panel')).toBeNull()

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', bubbles: true }))
    })
    expect(queryByTestId('pod-log-panel')).not.toBeNull()

    // Stack disappears completely when empty
    await act(async () => {
      setState({ game: { ...fourPlayerArena(), stack: {} } } as never)
    })
    expect(queryByTestId('pod-stack-panel')).toBeNull()
  })

  it('does not mount pod-right-dock in 2-player Standard mode', () => {
    const { queryByTestId, container } = show({ game: duel(), myPlayerId: 'p1', settings: { ...initialState.settings } })
    expect(queryByTestId('pod-right-dock')).toBeNull()
    expect(container.querySelector('.game-body')?.classList.contains('has-pod-dock')).toBe(false)
    // 2-player Standard retains the strip drawer toggles and split toggle on ActionButton
    expect(queryByTestId('drawer-tab-tracker')).not.toBeNull()
    expect(queryByTestId('pass-split-toggle')).not.toBeNull()
  })

  it('reduces Pod HUD clutter by keeping primary Pass and PhaseBar clean while tucking skips, panels, rollback and concede in GameMenu', () => {
    const game = { ...fourPlayerArena(), rollbackTurnsAllowed: true }
    const { container, getByTestId, queryByTestId } = show({
      game,
      myPlayerId: 'p1',
      settings: { ...initialState.settings },
    })

    // Primary PhaseBar and primary Pass/Resolve button remain directly visible and clean
    expect(container.querySelector('.phase-bar')).not.toBeNull()
    expect(container.querySelector('.big-action-btn')).not.toBeNull()

    // Inline strip clutter and the split chevron toggle beside Pass are removed in Pod UI
    expect(queryByTestId('pass-split-toggle')).toBeNull()
    expect(queryByTestId('drawer-tab-tracker')).toBeNull()
    expect(queryByTestId('drawer-tab-commander')).toBeNull()
    expect(queryByTestId('drawer-tab-mechanics')).toBeNull()

    // Compact GameMenu (⋯) exposes secondary controls and drawers on demand
    fireEvent.click(getByTestId('game-menu-btn'))
    const menu = getByTestId('game-menu')
    expect(menu.querySelector('.leave-game-btn')).not.toBeNull()
    expect(menu.querySelector('.rollback-game-btn')).not.toBeNull()
    expect(menu.querySelector('[data-testid="game-menu-skips-toggle"]')).not.toBeNull()
    fireEvent.click(getByTestId('game-menu-drawer-tracker'))
    expect(getByTestId('game-drawer').getAttribute('data-tab')).toBe('tracker')
  })

  it('supports 2-player pod mode cleanly with PodRightDock and compact menu when pod layout is chosen', () => {
    const { container, getByTestId, queryByTestId } = show({
      game: duel(),
      myPlayerId: 'p1',
      settings: { ...initialState.settings, boardLayout: 'pod', boardLayoutManual: true },
    })
    expect(getByTestId('pod-board')).not.toBeNull()
    expect(getByTestId('pod-right-dock')).not.toBeNull()
    expect(container.querySelector('.game-body')?.classList.contains('has-pod-dock')).toBe(true)
    expect(queryByTestId('pass-split-toggle')).toBeNull()
  })

  it('places hand visibility and local Pod seat-focus toggles directly on the main phase bar and keeps both seat-focus toggles aligned', () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined)
    document.documentElement.requestFullscreen = requestFullscreen

    const { container, getByTestId, queryByTestId } = show({
      game: {
        ...fourPlayerArena(),
        myHand: {
          'h-1': { id: 'h-1', name: 'Sol Ring', manaValue: 1, expansionSetCode: 'CMD', cardNumber: '1' },
        },
      },
      myPlayerId: 'p1',
      settings: { ...initialState.settings },
    })

    const phaseBar = container.querySelector('.phase-bar')!
    const handToggle = getByTestId('hand-visibility-toggle')
    const phaseFocusToggle = getByTestId('seat-focus-toggle')
    const localSeatFocusBtn = getByTestId('seat-focus-p1')
    expect(phaseBar.contains(handToggle)).toBe(true)
    expect(phaseBar.contains(phaseFocusToggle)).toBe(true)
    expect(getByTestId('seat-controls-p1').contains(handToggle)).toBe(false)
    expect(getByTestId('seat-controls-p1').contains(phaseFocusToggle)).toBe(false)
    expect(phaseFocusToggle.getAttribute('aria-pressed')).toBe('false')
    expect(localSeatFocusBtn.getAttribute('aria-pressed')).toBe('false')
    expect(getByTestId('hand-bar')).not.toBeNull()

    // Hand collapse and restore via pill
    fireEvent.click(handToggle)
    expect(queryByTestId('hand-bar')).toBeNull()
    const restorePill = getByTestId('hand-restore-pill')
    expect(restorePill).not.toBeNull()
    fireEvent.click(restorePill)
    expect(getByTestId('hand-bar')).not.toBeNull()
    expect(queryByTestId('hand-restore-pill')).toBeNull()

    // Main PhaseBar focus toggle expands local Pod seat and aligns with seat-focus-p1 (no browser fullscreen)
    fireEvent.click(phaseFocusToggle)
    expect(requestFullscreen).not.toHaveBeenCalled()
    expect(container.querySelector('.pod-board')?.classList.contains('pod-board--focused')).toBe(true)
    expect(getByTestId('pod-quadrant-p1').classList.contains('pod-cell--focused')).toBe(true)
    expect(getByTestId('pod-seat-switcher')).not.toBeNull()
    expect(getByTestId('pod-focus-4box')).not.toBeNull()
    expect(getByTestId('pod-quick-switch-p2')).not.toBeNull()
    expect(phaseFocusToggle.getAttribute('aria-pressed')).toBe('true')
    expect(localSeatFocusBtn.getAttribute('aria-pressed')).toBe('true')

    // Switching to an opponent un-presses both local seat focus toggles together
    fireEvent.click(getByTestId('pod-quick-switch-p2'))
    expect(getByTestId('pod-quadrant-p2').classList.contains('pod-cell--focused')).toBe(true)
    expect(phaseFocusToggle.getAttribute('aria-pressed')).toBe('false')
    expect(localSeatFocusBtn.getAttribute('aria-pressed')).toBe('false')

    // Clicking PhaseBar focus toggle while viewing Bob switches focus back to local seat p1
    fireEvent.click(phaseFocusToggle)
    expect(getByTestId('pod-quadrant-p1').classList.contains('pod-cell--focused')).toBe(true)
    expect(phaseFocusToggle.getAttribute('aria-pressed')).toBe('true')
    expect(localSeatFocusBtn.getAttribute('aria-pressed')).toBe('true')

    // Clicking seat-focus-p1 returns to 4-Box Pod and updates PhaseBar toggle too
    fireEvent.click(localSeatFocusBtn)
    expect(container.querySelector('.pod-board')?.classList.contains('pod-board--focused')).toBe(false)
    expect(queryByTestId('pod-seat-switcher')).toBeNull()
    expect(phaseFocusToggle.getAttribute('aria-pressed')).toBe('false')
    expect(localSeatFocusBtn.getAttribute('aria-pressed')).toBe('false')

    // Clicking PhaseBar focus toggle again focuses p1 and pod-focus-4box returns to 4-Box Pod
    fireEvent.click(phaseFocusToggle)
    expect(getByTestId('pod-quadrant-p1').classList.contains('pod-cell--focused')).toBe(true)
    fireEvent.click(getByTestId('pod-focus-4box'))
    expect(phaseFocusToggle.getAttribute('aria-pressed')).toBe('false')
    expect(localSeatFocusBtn.getAttribute('aria-pressed')).toBe('false')
  })

  it('omits Pod seat-focus toggle on the main phase bar in 2-player Standard mode', () => {
    const { getByTestId, queryByTestId } = show({
      game: duel(),
      myPlayerId: 'p1',
      settings: { ...initialState.settings },
    })
    expect(getByTestId('hand-visibility-toggle')).not.toBeNull()
    expect(queryByTestId('seat-focus-toggle')).toBeNull()
  })

  it('updates player name/life badges immediately in sync with TurnOrderRing when life changes (even after a targeted stack spell)', () => {
    resetGameEventOrder()
    const makePodState = (bobLife: number, stack: Record<string, ReturnType<typeof makeCard>>, activeId: string) =>
      makeGameView({
        turn: activeId === 'p1' ? 1 : 2,
        phase: 'PRECOMBAT_MAIN',
        step: 'PRECOMBAT_MAIN',
        activePlayerId: activeId,
        activePlayerName: activeId === 'p1' ? 'Alice' : 'Bob',
        priorityPlayerName: activeId === 'p1' ? 'Alice' : 'Bob',
        myPlayerId: 'p1',
        stack,
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, life: 40, isActive: activeId === 'p1', hasPriority: activeId === 'p1', commandList: [] }),
          makePlayer({ playerId: 'p2', name: 'Bob', life: bobLife, isActive: activeId === 'p2', hasPriority: activeId === 'p2', commandList: [] }),
          makePlayer({ playerId: 'p3', name: 'Carol', life: 40, commandList: [] }),
        ],
      })

    const initial = makePodState(40, { 'bolt-1': makeCard({ id: 'bolt-1', name: 'Lightning Bolt', targets: ['p2'] }) }, 'p1')
    const { container } = show({
      gameId: 'game-life-sync',
      game: initial,
      myPlayerId: 'p1',
      settings: { ...initialState.settings, effects: false },
    })

    const bobBarBefore = container.querySelector('.player-info-bar[data-player-id="p2"]')!
    expect(bobBarBefore.getAttribute('data-life')).toBe('40')
    expect(bobBarBefore.querySelector('.life-value')?.textContent).toBe('40')

    act(() => {
      handleMessage({
        type: 'event',
        method: 'GAME_UPDATE',
        objectId: 'game-life-sync',
        messageId: 10,
        data: { gameView: makePodState(37, {}, 'p2') },
      })
    })

    const bobBarAfter = container.querySelector('.player-info-bar[data-player-id="p2"]')!
    expect(bobBarAfter.getAttribute('data-life')).toBe('37')
    expect(bobBarAfter.querySelector('.life-value')?.textContent).toBe('37')
    expect(container.querySelector('[data-testid="version-badge"]')).toBeNull()
  })

  it('opens a scrollable floating hand popup from phase bar/menu and auto-closes when casting a card or playing a land', async () => {
    setLanguage('en')
    const uuidSpy = vi.spyOn(cmds, 'sendPlayerUUID').mockResolvedValue({ type: 'result', action: 'sendPlayerUUID', ok: true })
    try {
      const bolt = makeCard({ id: 'h-bolt', name: 'Lightning Bolt', cardTypes: ['INSTANT'], manaValue: 1 })
      const mountain = makeCard({ id: 'h-mtn', name: 'Mountain', cardTypes: ['LAND'], manaValue: 0 })
      const makeHandGame = (myHand: Record<string, typeof bolt>, extra: Partial<GameView> = {}) =>
        makeGameView({
          activePlayerId: 'p1',
          myPlayerId: 'p1',
          myHand,
          players: [
            makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: true, hasPriority: true, commandList: [] }),
            makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
          ],
          ...extra,
        })

      const { getByTestId, queryByTestId } = show({
        gameId: 'g-hand-popup',
        game: makeHandGame({ 'h-bolt': bolt, 'h-mtn': mountain }),
        playableIds: ['h-bolt', 'h-mtn'],
      })

      // Open via PhaseBar toggle next to Demonstrate Loop
      const popupToggle = getByTestId('hand-popup-toggle')
      expect(getByTestId('loop-helper-toggle').nextElementSibling).toBe(popupToggle)
      fireEvent.click(popupToggle)

      const overlay = getByTestId('hand-popup-overlay')
      expect(overlay.querySelector('.pile-overlay-scroll')).not.toBeNull()
      expect(overlay.textContent).toContain('Lightning Bolt')
      expect(overlay.textContent).toContain('Mountain')

      // Drawing another card does not close the popup
      const island = makeCard({ id: 'h-isl', name: 'Island', cardTypes: ['LAND'], manaValue: 0 })
      await act(async () => {
        setState({ game: makeHandGame({ 'h-bolt': bolt, 'h-mtn': mountain, 'h-isl': island }) } as never)
      })
      expect(queryByTestId('hand-popup-overlay')).not.toBeNull()

      // Clicking a playable card casts/plays it and closes the popup back to the battlefield
      const mtnCard = overlay.querySelector('[data-card-id="h-mtn"]') as HTMLElement
      fireEvent.click(mtnCard)
      expect(uuidSpy).toHaveBeenCalledWith('h-mtn', 'g-hand-popup')
      expect(queryByTestId('hand-popup-overlay')).toBeNull()
      expect(getState().handPopupOpen).toBe(false)

      // Re-open via toggle, then simulate a spell leaving hand onto the stack (auto-close)
      fireEvent.click(getByTestId('hand-popup-toggle'))
      expect(queryByTestId('hand-popup-overlay')).not.toBeNull()
      await act(async () => {
        setState({
          game: makeHandGame(
            { 'h-isl': island },
            { stack: { 'h-bolt': bolt } },
          ),
        } as never)
      })
      expect(queryByTestId('hand-popup-overlay')).toBeNull()
      expect(getState().handPopupOpen).toBe(false)
    } finally {
      uuidSpy.mockRestore()
      setLanguage('es')
    }
  })

  it('keeps middle bar toggles/spacing unshifted by the stack sidebar while compressing the battlefield slightly', () => {
    const stripCss = readFileSync(join(process.cwd(), 'src/game/GameStrip.css'), 'utf8')
    const phaseCss = readFileSync(join(process.cwd(), 'src/game/PhaseBar.css'), 'utf8')
    const ringCss = readFileSync(join(process.cwd(), 'src/board/TurnOrderRing.css'), 'utf8')
    const dockCss = readFileSync(join(process.cwd(), 'src/game/PodRightDock.css'), 'utf8')
    const gameCss = readFileSync(join(process.cwd(), 'src/game/GameScreen.css'), 'utf8')

    // Battlefield sits in minmax(0, 1fr) beside .pod-right-dock so the stack compresses the board instead of covering it
    expect(gameCss).toMatch(/\.game-body\.has-pod-dock\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto/)
    expect(dockCss).toMatch(/\.pod-stack-panel\s*\{[^}]*width:\s*clamp\(200px,\s*17vw,\s*270px\)/)
    // Middle bar left controls/toggles do not compress when TurnOrderRing container shrinks
    expect(stripCss).toMatch(/\.game-strip-left\s*\{[^}]*flex-shrink:\s*0/)
    expect(stripCss).toMatch(/\.game-strip-center\s*\{[^}]*flex:\s*1\s+1\s+0[^}]*container:\s*strip\s*\/\s*inline-size/)
    expect(phaseCss).toMatch(/\.phase-bar-actions\s*\{[^}]*flex-shrink:\s*0/)
    expect(ringCss).toMatch(/@container\s+strip\s*\(max-width:\s*540px\)/)
  })
})
