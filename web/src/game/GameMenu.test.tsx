import { render, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import GameMenu from './GameMenu'
import { reset } from '../state/store'
import { getState, setState } from '../state/state'
import { setLanguage } from '../i18n'
import { makeGameView, makePlayer } from '../__fixtures__/gameViews'

vi.mock('../ui/confirmDialog', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }))

vi.mock('../net/commands', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../net/commands')>()
  return {
    ...mod,
    sendPlayerAction: vi.fn().mockResolvedValue({ ok: true }),
    quitMatch: vi.fn().mockResolvedValue({ ok: true }),
    stopWatching: vi.fn().mockResolvedValue({ ok: true }),
    leaveChat: vi.fn().mockResolvedValue({ ok: true }),
    leaveTable: vi.fn().mockResolvedValue({ ok: true }),
  }
})

function openMenu(container: HTMLElement) {
  const btn = container.querySelector('[data-testid="game-menu-btn"]')
  expect(btn).not.toBeNull()
  fireEvent.click(btn!)
  return container.querySelector('[data-testid="game-menu"]')
}

describe('GameMenu', () => {
  beforeEach(() => {
    reset()
    setLanguage('es')
  })

  it('renders closed with only the ⋯ button', () => {
    const { container } = render(<GameMenu />)
    expect(container.querySelector('[data-testid="game-menu-btn"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="game-menu"]')).toBeNull()
  })

  it('opens a menu with leave, settings, help and fullscreen (no stops/views/appearance/about)', () => {
    const { container } = render(<GameMenu />)
    const menu = openMenu(container)
    expect(menu).not.toBeNull()
    expect(menu!.querySelector('.leave-match-btn')).not.toBeNull()
    expect(menu!.querySelector('[data-testid="game-menu-settings"]')).not.toBeNull()
    expect(menu!.querySelector('[data-testid="game-menu-help"]')).not.toBeNull()
    expect(menu!.querySelector('[data-testid="game-menu-fullscreen"]')).not.toBeNull()
    expect(menu!.querySelector('[data-testid="game-menu-phase-stops"]')).toBeNull()
    expect(menu!.querySelector('[data-testid="game-menu-layout-standard"]')).toBeNull()
    expect(menu!.querySelector('[data-testid="game-menu-appearance"]')).toBeNull()
    expect(menu!.querySelector('[data-testid="game-menu-about"]')).toBeNull()
  })

  it('shows no concede or rollback without a controlled player', () => {
    const { container } = render(<GameMenu />)
    const menu = openMenu(container)
    expect(menu!.querySelector('.leave-game-btn')).toBeNull()
    expect(menu!.querySelector('.rollback-game-btn')).toBeNull()
  })

  it('shows concede and rollback for a player when rollbacks are allowed', () => {
    setState({
      game: makeGameView({
        rollbackTurnsAllowed: true,
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true }),
          makePlayer({ playerId: 'p2', name: 'Bob' }),
        ],
      }),
    })
    const { container } = render(<GameMenu />)
    const menu = openMenu(container)
    expect(menu!.querySelector('.leave-game-btn')).not.toBeNull()
    expect(menu!.querySelector('.rollback-game-btn')).not.toBeNull()
  })

  it('opens the full settings modal on the gameplay section', () => {
    const { container } = render(<GameMenu />)
    const menu = openMenu(container)
    fireEvent.click(menu!.querySelector('[data-testid="game-menu-settings"]')!)
    expect(container.querySelector('[data-testid="game-menu"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="settings-modal"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="settings-phase-stops"]')).not.toBeNull()
  })

  it('DLG-11: the settings modal opened from the menu is mounted on the body, outside the top bar', () => {
    const { container } = render(<GameMenu />)
    const menu = openMenu(container)
    fireEvent.click(menu!.querySelector('[data-testid="game-menu-settings"]')!)
    const modal = document.body.querySelector('[data-testid="settings-modal"]')
    expect(modal).not.toBeNull()
    expect(container.contains(modal)).toBe(false)
  })

  it('CTL-5: the arrows open the menu on its first item, a click leaves the focus where it was, and Escape closes it', () => {
    const { container } = render(<GameMenu />)
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="game-menu-btn"]')!
    fireEvent.click(btn)
    const menu = container.querySelector('[data-testid="game-menu"]')!
    expect(menu.classList.contains('ui-popover')).toBe(true)
    expect(menu.contains(document.activeElement)).toBe(false)
    fireEvent.click(btn)
    btn.focus()
    fireEvent.keyDown(btn, { key: 'ArrowDown' })
    expect(container.querySelector('[data-testid="game-menu"]')?.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-testid="game-menu"]')).toBeNull()
    expect(document.activeElement).toBe(btn)
  })

  it('GME-1: leaving a game where every opponent has left does not concede', async () => {
    const { sendPlayerAction, quitMatch } = await import('../net/commands')
    setState({
      phase: 'game',
      gameId: 'g-alone',
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true }),
          makePlayer({ playerId: 'p2', name: 'Bob', hasLeft: true }),
        ],
      }),
    })

    const { container } = render(<GameMenu />)
    const menu = openMenu(container)
    fireEvent.click(menu!.querySelector('.leave-match-btn')!)

    await vi.waitFor(() => expect(getState().phase).toBe('lobby'))
    expect(quitMatch).toHaveBeenCalledWith('g-alone')
    expect(sendPlayerAction).not.toHaveBeenCalledWith('CONCEDE', 'g-alone')
  })

  it('tucks Pod drawers and skip/auto-pass controls cleanly inside GameMenu when provided', () => {
    const onSkip = vi.fn()
    const onToggle = vi.fn()
    setState({
      gameId: 'g-pod',
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true }),
          makePlayer({ playerId: 'p2', name: 'Bob' }),
        ],
      }),
    })
    const { container } = render(
      <GameMenu
        onSkip={onSkip}
        podDrawers={{
          active: null,
          onToggle,
          hasCommanders: true,
          hasActiveMechanics: true,
          mechanicsCount: 2,
        }}
      />,
    )
    const menu = openMenu(container)!
    expect(menu.querySelector('[data-testid="game-menu-drawer-tracker"]')).not.toBeNull()
    expect(menu.querySelector('[data-testid="game-menu-drawer-commander"]')).not.toBeNull()
    expect(menu.querySelector('[data-testid="game-menu-drawer-mechanics"]')).not.toBeNull()
    expect(menu.querySelector('[data-testid="game-menu-mechanics-count"]')?.textContent).toBe('2')

    expect(menu.querySelector('[data-testid="game-menu-skips-panel"]')).toBeNull()
    fireEvent.click(menu.querySelector('[data-testid="game-menu-skips-toggle"]')!)
    expect(menu.querySelector('[data-testid="game-menu-skips-panel"]')).not.toBeNull()
    expect(menu.querySelector('[data-testid="game-menu-hold-priority"]')).not.toBeNull()
    expect(menu.querySelector('[data-testid="game-menu-smart-stops"]')).not.toBeNull()

    fireEvent.click(menu.querySelector('[data-testid="game-menu-skip-turn"]')!)
    expect(onSkip).toHaveBeenCalledWith('PASS_PRIORITY_UNTIL_NEXT_TURN')
  })

  it('renders Pass until affected inside Pod pass options submenu and marks F8 when active', () => {
    setLanguage('en')
    setState({
      gameId: 'g-pod-affected',
      passUntilAffected: true,
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true }),
          makePlayer({ playerId: 'p2', name: 'Bob' }),
        ],
      }),
    })
    const onSkip = vi.fn()
    const { container } = render(<GameMenu onSkip={onSkip} />)
    const menu = openMenu(container)!
    expect(menu.querySelector('[data-testid="game-menu-active-skip-key"]')?.textContent).toBe('F8')
    fireEvent.click(menu.querySelector('[data-testid="game-menu-skips-toggle"]')!)
    const affectedItem = menu.querySelector('[data-testid="game-menu-skip-affected"]')!
    expect(affectedItem.textContent).toContain('Pass until affected')
    fireEvent.click(affectedItem)
    expect(onSkip).toHaveBeenCalledWith('PASS_UNTIL_AFFECTED')
  })

  it('exposes the floating hand popup option in the three-dot menu for controlled players', () => {
    setLanguage('en')
    setState({
      gameId: 'g-hand-menu',
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true }),
          makePlayer({ playerId: 'p2', name: 'Bob' }),
        ],
      }),
    })
    const { container } = render(<GameMenu onSkip={vi.fn()} />)
    const menu = openMenu(container)!
    const item = menu.querySelector('[data-testid="game-menu-hand-popup"]')!
    expect(item).not.toBeNull()
    expect(item.textContent).toContain('Open hand popup')
    fireEvent.click(item)
    expect(getState().handPopupOpen).toBe(true)
    expect(container.querySelector('[data-testid="game-menu"]')).toBeNull()
  })
})
