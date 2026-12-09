import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PodBoard from './PodBoard'
import { PRIORITY_HIGHLIGHT_DEBOUNCE_MS, podQuadrantOrder } from './TwoHeadedBoard'
import { setLanguage } from '../i18n'
import { setHandHidden, setPodFocusedSeat, setSetting } from '../state/store'
import TurnOrderRing from './TurnOrderRing'
import CommanderDamageMatrix, { COMMANDER_LETHAL } from '../game/CommanderDamageMatrix'
import { commanderDamageRule, commanderInfoRule, makeCard, makeGameView, makePermanent, makePlayer } from '../__fixtures__/gameViews'
import { resetCommanderMemory } from './commanders'
import type { CardView, GameView } from '../net/types'

declare const process: { cwd(): string }

describe('PodBoard', () => {
  // La memoria de comandantes por partida (roster persistente) contaminaría entre tests
  // que reutilizan las mismas playerIds: se reinicia con cada test.
  afterEach(() => {
    cleanup()
    resetCommanderMemory()
    setHandHidden(false)
    setPodFocusedSeat(null)
  })

  function makeCommander(id: string, name: string, castCount = 0, extraRules: string[] = []): CardView {
    return {
      id,
      name,
      manaValue: 3,
      expansionSetCode: 'TEST',
      cardNumber: '1',
      mageObjectType: 'COMMANDER',
      rules: [commanderInfoRule(castCount), ...extraRules],
    } as unknown as CardView
  }

  function fourPlayerGame(overrides?: Partial<GameView>): GameView {
    return makeGameView({
      players: [
        makePlayer({
          playerId: 'p1',
          name: 'Alice',
          controlled: true,
          isActive: true,
          hasPriority: true,
          life: 40,
          commandList: [makeCommander('cmd-alice', 'Atraxa, Praetors Voice')],
        }),
        makePlayer({
          playerId: 'p2',
          name: 'Bob',
          life: 40,
          commandList: [makeCommander('cmd-bob', 'Urza, Lord High Artificer')],
        }),
        makePlayer({
          playerId: 'p3',
          name: 'Carol',
          life: 40,
          commandList: [makeCommander('cmd-carol', 'Edgar Markov')],
        }),
        makePlayer({
          playerId: 'p4',
          name: 'Dave',
          life: 40,
          commandList: [makeCommander('cmd-dave', 'Krenko, Mob Boss')],
        }),
      ],
      activePlayerId: 'p1',
      activePlayerName: 'Alice',
      turn: 5,
      ...overrides,
    })
  }

  it('renders 4-player pod with all zones and CommandZones', () => {
    const game = fourPlayerGame()
    const { container, getByTestId } = render(<PodBoard game={game} />)
    expect(getByTestId('pod-board')).not.toBeNull()
    expect(getByTestId('pod-board-main')).not.toBeNull()
    const podCells = container.querySelectorAll('.pod-cell')
    expect(podCells.length).toBe(4)
    const boardZones = container.querySelectorAll('.board-zone')
    expect(boardZones.length).toBe(4)
    const commanderZones = container.querySelectorAll('.command-zone')
    expect(commanderZones.length).toBe(4)
  })

  it('renders my hand in the full-width hand bar below the pod grid (not in my cell)', () => {
    const game = fourPlayerGame({
      myPlayerId: 'p1',
      myHand: {
        'h-1': makeCard({ id: 'h-1', name: 'Lightning Bolt', parentId: 'h-1' }),
        'h-2': makeCard({ id: 'h-2', name: 'Counterspell', parentId: 'h-2' }),
        'h-3': makeCard({ id: 'h-3', name: 'Serra Angel', parentId: 'h-3' }),
      },
    })
    const { container, getByTestId } = render(<PodBoard game={game} />)
    const bar = getByTestId('hand-bar')
    expect(bar).not.toBeNull()
    expect(bar.querySelectorAll('.hand-card-slot').length).toBe(3)
    // la barra es hermana de las filas del pod (fuera de las celdas)
    expect(bar.parentElement?.classList.contains('pod-board')).toBe(true)
    // mi celda ya no contiene mano
    expect(container.querySelector('.player-zone .hand-card-slot')).toBeNull()
  })

  it('keeps opponent mini-hands inside their pod cells', () => {
    setSetting('gameUi', 'v1')
    const game = fourPlayerGame({
      myPlayerId: 'p1',
      myHand: {
        'h-1': makeCard({ id: 'h-1', name: 'Forest', parentId: 'h-1' }),
      },
      opponentHands: {
        Bob: { 'oh-1': { id: 'oh-1' } },
        Carol: { 'oh-2': { id: 'oh-2' } },
        Dave: { 'oh-3': { id: 'oh-3' } },
      },
    })
    const bob = (game.players![1] as unknown as Record<string, unknown>)
    bob['handCount'] = 1
    const carol = (game.players![2] as unknown as Record<string, unknown>)
    carol['handCount'] = 1
    const dave = (game.players![3] as unknown as Record<string, unknown>)
    dave['handCount'] = 1
    const { container, getByTestId } = render(<PodBoard game={game} />)
    expect(getByTestId('hand-bar')).not.toBeNull()
    // las 3 mini-manos de los rivales (el de abajo-esquina es .opponent-zone.mirrored)
    expect(container.querySelectorAll('.board-zone .hand-card-slot').length).toBe(3)
    expect(container.querySelector('.pod-cell--me .hand-card-slot')).toBeNull()
    expect(container.querySelectorAll('.board-zone .hand-zone.compact').length).toBe(3)
    setSetting('gameUi', 'v1')
  })

  it('hides the hand bar for spectators', () => {
    const game = makeGameView({
      activePlayerId: 'p2',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: false, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', controlled: false, commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', controlled: false, commandList: [] }),
        makePlayer({ playerId: 'p4', name: 'Dave', controlled: false, commandList: [] }),
      ],
    })
    const { container } = render(<PodBoard game={game} />)
    expect(container.querySelector('[data-testid="hand-bar"]')).toBeNull()
  })

  it('renders TurnOrderRing with 4 seats and highlights active', () => {
    const game = fourPlayerGame({ activePlayerId: 'p3' })
    const { getByTestId, container } = render(<TurnOrderRing players={game.players ?? []} activePlayerId={game.activePlayerId ?? ''} />)
    const ring = getByTestId('turn-order-ring')
    expect(ring).not.toBeNull()
    expect(ring.classList.contains('count-4')).toBe(true)
    const activeSeat = getByTestId('tor-seat-p3')
    expect(activeSeat.classList.contains('is-active')).toBe(true)
    expect(activeSeat.getAttribute('data-active')).toBe('true')
    const inactiveSeat = getByTestId('tor-seat-p1')
    expect(inactiveSeat.classList.contains('is-active')).toBe(false)
    const seats = container.querySelectorAll('.tor-seat')
    expect(seats.length).toBe(4)
  })

  it('TurnOrderRing shows progression around the pod', () => {
    const game = fourPlayerGame({ activePlayerId: 'p2' })
    const { getByTestId } = render(<TurnOrderRing players={game.players ?? []} activePlayerId={game.activePlayerId ?? ''} />)
    // orden real de turnos = inverso a la lista: p4 → p3 → p2 → p1 ↺
    const arrow = getByTestId('tor-arrow-p2-p1')
    expect(arrow.classList.contains('is-active-edge')).toBe(true)
    const nonActiveArrow = getByTestId('tor-arrow-p4-p3')
    expect(nonActiveArrow.classList.contains('is-active-edge')).toBe(false)
  })

  it('renders CommanderDamageMatrix overlay when commanders exist', () => {
    const game = fourPlayerGame()
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    const matrix = getByTestId('commander-damage-matrix')
    expect(matrix).not.toBeNull()
    const table = getByTestId('cdm-table')
    expect(table).not.toBeNull()
    const headerCells = table.querySelectorAll('.cdm-commander-head')
    expect(headerCells.length).toBe(4)
    const rows = table.querySelectorAll('tbody tr')
    expect(rows.length).toBe(4)
  })

  it('shows a commander that is out of the command zone, with the damage it dealt', () => {
    // The state that actually happens in a game: Alice cast her commander, so it sits on
    // the battlefield and commandList is empty for her. Reading the roster from commandList
    // alone dropped the column (and the 7 damage with it) for the rest of the game.
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({
          playerId: 'p1',
          name: 'Alice',
          controlled: true,
          commandList: [],
          battlefield: {
            'perm-atraxa': makePermanent({
              id: 'perm-atraxa',
              name: 'Atraxa, Grand Unifier',
              rules: [commanderInfoRule(1), commanderDamageRule(7, 'Bob')],
            }),
          },
        }),
        makePlayer({ playerId: 'p2', name: 'Bob', life: 33, commandList: [makeCommander('cmd-bob', 'Urza')] }),
        makePlayer({ playerId: 'p3', name: 'Carol', commandList: [makeCommander('cmd-carol', 'Edgar')] }),
      ],
    })
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    // Two columns: Alice's cast Atraxa and Carol's Edgar (the commander Bob controls).
    expect(getByTestId('cdm-table').querySelectorAll('.cdm-commander-head').length).toBe(3)
    const cell = getByTestId('cdm-cell-p2-perm-atraxa')
    expect(cell.textContent?.trim()).toBe('7')
    expect(getByTestId('cdm-cell-p1-perm-atraxa').textContent?.trim()).toBe('—')
  })

  it('reads commander damage from the rules lines the server sends', () => {
    // Bob has taken 21 from Alice's Atraxa (lethal), 14 from Carol's Edgar and nothing from
    // Dave's Krenko, whose player counter must not be read as damage.
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({
          playerId: 'p1',
          name: 'Alice',
          controlled: true,
          commandList: [makeCommander('cmd-alice', 'Atraxa', 0, [commanderDamageRule(21, 'Bob')])],
        }),
        makePlayer({ playerId: 'p2', name: 'Bob', life: 5, commandList: [makeCommander('cmd-bob', 'Urza')] }),
        makePlayer({
          playerId: 'p3',
          name: 'Carol',
          commandList: [makeCommander('cmd-carol', 'Edgar', 0, [commanderDamageRule(14, 'Bob')])],
        }),
        makePlayer({
          playerId: 'p4',
          name: 'Dave',
          commandList: [makeCommander('cmd-dave', 'Krenko')],
          counters: [{ name: 'Commander damage', count: 9 }],
        }),
      ],
    })
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    const lethalCell = getByTestId('cdm-cell-p2-cmd-alice')
    expect(lethalCell.textContent?.trim()).toBe('21')
    expect(lethalCell.classList.contains('is-lethal')).toBe(true)
    expect(lethalCell.getAttribute('data-lethal')).toBe('true')
    const warningCell = getByTestId('cdm-cell-p2-cmd-carol')
    expect(warningCell.textContent?.trim()).toBe('14')
    expect(warningCell.classList.contains('is-warning')).toBe(false)
    expect(getByTestId('cdm-cell-p2-cmd-dave').textContent?.trim()).toBe('0')
  })

  it('highlights a commander that reaches the warning band', () => {
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [makeCommander('cmd-alice', 'Atraxa')] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [makeCommander('cmd-bob', 'Urza')] }),
        makePlayer({
          playerId: 'p3',
          name: 'Carol',
          commandList: [makeCommander('cmd-carol', 'Edgar', 0, [commanderDamageRule(16, 'Bob')])],
        }),
      ],
    })
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    const warnCell = getByTestId('cdm-cell-p2-cmd-carol')
    expect(warnCell.textContent?.trim()).toBe('16')
    expect(warnCell.classList.contains('is-warning')).toBe(true)
    expect(COMMANDER_LETHAL).toBe(21)
  })

  it('gives one column per commander object, even when two players share the name', () => {
    // Legal in Commander: two decks may run Krenko. Alice's dealt 10 to Carol, Dave's dealt
    // 15. Reading by name instead of by object showed 15 in both columns.
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({
          playerId: 'p1',
          name: 'Alice',
          controlled: true,
          commandList: [makeCommander('cmd-alice-krenko', 'Krenko, Mob Boss', 0, [commanderDamageRule(10, 'Carol')])],
          battlefield: {
            'cmd-alice-krenko': makePermanent({ id: 'cmd-alice-krenko', name: 'Krenko, Mob Boss', rules: [commanderDamageRule(10, 'Carol')] }),
          },
        }),
        makePlayer({ playerId: 'p2', name: 'Carol', commandList: [makeCommander('cmd-carol', 'Edgar Markov')] }),
        makePlayer({
          playerId: 'p3',
          name: 'Dave',
          commandList: [makeCommander('cmd-dave-krenko', 'Krenko, Mob Boss', 0, [commanderDamageRule(15, 'Carol')])],
          battlefield: {
            'cmd-dave-krenko': makePermanent({ id: 'cmd-dave-krenko', name: 'Krenko, Mob Boss', rules: [commanderDamageRule(15, 'Carol')] }),
          },
        }),
      ],
    })
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    const table = getByTestId('cdm-table')
    expect(table.querySelectorAll('.cdm-commander-head').length).toBe(3)
    const carol = table.querySelector('[data-testid="cdm-row-p2"]')!
    const cells = Array.from(carol.querySelectorAll('td[data-damage]')).map((td) => td.getAttribute('data-damage'))
    expect(cells).toEqual(['10', '0', '15'])
  })

  it('lists every seat of a six player FFA, not just the four the board paints', () => {
    const names = ['Alice', 'Bob', 'Carol', 'Dave', 'Eve', 'Frank']
    const game = makeGameView({
      activePlayerId: 'p1',
      players: names.map((name, i) =>
        makePlayer({
          playerId: `p${i + 1}`,
          name,
          controlled: i === 0,
          commandList: [makeCommander(`cmd-${i + 1}`, `Commander ${name}`)],
        }),
      ),
    })
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    const table = getByTestId('cdm-table')
    expect(table.querySelectorAll('tbody tr').length).toBe(6)
    expect(table.querySelectorAll('.cdm-commander-head').length).toBe(6)
    const cards = getByTestId('cdm-cards-list')
    expect(cards.querySelectorAll('.cdm-player-card').length).toBe(6)
  })

  it('shows partner commanders as separate columns (no eight column cap)', () => {
    const players = ['Alice', 'Bob'].map((name, i) =>
      makePlayer({
        playerId: `p${i + 1}`,
        name,
        controlled: i === 0,
        commandList: Array.from({ length: 5 }, (_, n) => makeCommander(`cmd-${i + 1}-${n}`, `${name} ${n}`)),
      }),
    )
    const { getByTestId } = render(<CommanderDamageMatrix game={makeGameView({ activePlayerId: 'p1', players })} />)
    expect(getByTestId('cdm-table').querySelectorAll('.cdm-commander-head').length).toBe(10)
  })

  it('parses commander damage from card rules string fallback', () => {
    const atraxaWithRule = {
      id: 'cmd-alice',
      name: 'Atraxa, Praetors Voice',
      manaValue: 4,
      expansionSetCode: 'TEST',
      cardNumber: '1',
      mageObjectType: 'COMMANDER',
      rules: ['<b>Commander</b> did 7 combat damage to player Bob.'],
    } as unknown as CardView
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [atraxaWithRule] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
        makePlayer({ playerId: 'p4', name: 'Dave', commandList: [] }),
      ],
    })
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    const cell = getByTestId('cdm-cell-p2-cmd-alice')
    expect(cell.textContent?.trim()).toBe('7')
  })

  it('keeps the commander column and its damage while the commander is nowhere visible', () => {
    // Mano rival o biblioteca: el objeto del comandante desaparece del view entero. La
    // matriz no puede borrar la columna ni poner el daño a 0 — los totales congelados de
    // la última vista siguen siendo los vigentes (el daño solo se acumula en campo).
    const gv1 = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [makeCommander('cmd-a', 'Krenko, Mob Boss', 0, [commanderDamageRule(7, 'Bob')])] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      ],
    })
    const gv2 = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      ],
    })
    const { getByTestId, rerender } = render(<CommanderDamageMatrix game={gv1} />)
    expect(getByTestId('cdm-cell-p2-cmd-a').textContent?.trim()).toBe('7')
    rerender(<CommanderDamageMatrix game={gv2} />)
    expect(getByTestId('cdm-cell-p2-cmd-a').textContent?.trim()).toBe('7')
    expect(document.querySelectorAll('.cdm-commander-head').length).toBe(1)
  })

  it('keeps a companion that is also the commander as a damage column (Lurrus)', () => {
    const lurrus = {
      id: 'cmd-l',
      name: 'Lurrus of the Dream-Den',
      manaValue: 3,
      expansionSetCode: 'TEST',
      cardNumber: '1',
      mageObjectType: 'COMMANDER',
      rules: ['Companion — Your starting deck contains only cards with mana value 2 or less.', '<b>Commander</b> did 4 combat damage to player Bob.'],
    } as unknown as CardView
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [lurrus] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      ],
    })
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    expect(getByTestId('cdm-table').querySelectorAll('.cdm-commander-head').length).toBe(1)
    expect(getByTestId('cdm-cell-p2-cmd-l').textContent?.trim()).toBe('4')
  })

  it('shows — for own commander (self damage not counted)', () => {
    const game = fourPlayerGame()
    const { getByTestId } = render(<CommanderDamageMatrix game={game} />)
    const selfCell = getByTestId('cdm-cell-p1-cmd-alice')
    expect(selfCell.textContent?.trim()).toBe('—')
    expect(selfCell.classList.contains('is-self')).toBe(true)
  })

  it('handles spectator mode with 4 players (no controlled)', () => {
    const game = makeGameView({
      activePlayerId: 'p2',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: false, commandList: [makeCommander('cmd-a', 'A')] }),
        makePlayer({ playerId: 'p2', name: 'Bob', controlled: false, commandList: [makeCommander('cmd-b', 'B')] }),
        makePlayer({ playerId: 'p3', name: 'Carol', controlled: false, commandList: [makeCommander('cmd-c', 'C')] }),
        makePlayer({ playerId: 'p4', name: 'Dave', controlled: false, commandList: [makeCommander('cmd-d', 'D')] }),
      ],
    })
    const { container } = render(<PodBoard game={game} />)
    const zones = container.querySelectorAll('.board-zone')
    expect(zones.length).toBe(4)
    expect(container.querySelector('[data-testid="hand-bar"]')).toBeNull()
    const ring = render(<TurnOrderRing players={game.players ?? []} activePlayerId={game.activePlayerId ?? ''} />)
    const seats = ring.getByTestId('turn-order-ring').querySelectorAll('.tor-seat')
    expect(seats.length).toBe(4)
    const active = ring.getByTestId('tor-seat-p2')
    expect(active.classList.contains('is-active')).toBe(true)
  })

  it('clamps to max 4 players (XMage hard limit)', () => {
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
        makePlayer({ playerId: 'p4', name: 'Dave', commandList: [] }),
        makePlayer({ playerId: 'p5', name: 'Eve', commandList: [] }),
      ],
    })
    const { container } = render(<PodBoard game={game} />)
    const podCells = container.querySelectorAll('.pod-cell')
    expect(podCells.length).toBe(4)
    const ring = render(<TurnOrderRing players={game.players ?? []} activePlayerId={game.activePlayerId ?? ''} />)
    const seats = ring.getByTestId('turn-order-ring').querySelectorAll('.tor-seat')
    expect(seats.length).toBe(4)
  })

  it('renders gracefully with no commanders (empty matrix)', () => {
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      ],
    })
    const { getByTestId, container } = render(<PodBoard game={game} />)
    expect(getByTestId('pod-board')).not.toBeNull()
    const emptyMatrix = container.querySelector('.commander-damage-matrix.is-empty')
    expect(emptyMatrix).toBeNull()
    const direct = render(<CommanderDamageMatrix game={game} />)
    expect(direct.getByTestId('commander-damage-matrix').classList.contains('is-empty')).toBe(true)
  })

  it('TurnOrderRing standalone handles 3 players circular layout', () => {
    const players = [
      makePlayer({ playerId: 'p1', name: 'Alice', commandList: [] }),
      makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
    ]
    const { getByTestId, container } = render(<TurnOrderRing players={players} activePlayerId="p2" />)
    const ring = getByTestId('turn-order-ring')
    expect(ring.classList.contains('count-3')).toBe(true)
    expect(container.querySelectorAll('.tor-seat').length).toBe(3)
    expect(getByTestId('tor-seat-p2').classList.contains('is-active')).toBe(true)
  })

  it('does not render ring when no players', () => {
    const { container } = render(<TurnOrderRing players={[]} activePlayerId="" />)
    expect(container.firstChild).toBeNull()
  })

  it('collapses empty slots with fewer than 4 players (no dead half-board)', () => {
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      ],
    })
    const { container, getByTestId } = render(<PodBoard game={game} />)
    expect(getByTestId('pod-board')).not.toBeNull()
    expect(container.querySelectorAll('.pod-cell').length).toBe(4)
    expect(container.querySelectorAll('.pod-cell--empty').length).toBe(2)
  })

  it('spans the hand full-width with 3 players (bottom row collapses to me)', () => {
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
      ],
      myHand: {
        'h-1': makeCard({ id: 'h-1', name: 'Lightning Bolt', parentId: 'h-1' }),
      },
    })
    const { container } = render(<PodBoard game={game} />)
    const shell = container.querySelector('.pod-board')
    expect(shell?.classList.contains('pod-board--bottom-full')).toBe(true)
    expect(shell?.classList.contains('pod-board--top-full')).toBe(false)
    expect(container.querySelectorAll('.pod-cell--empty').length).toBe(1)
    expect(container.querySelector('[data-testid="hand-bar"]')).not.toBeNull()
  })

  it('keeps the half-width hand with 4 players (bottom-right occupied)', () => {
    const game = fourPlayerGame({
      myHand: {
        'h-1': makeCard({ id: 'h-1', name: 'Lightning Bolt', parentId: 'h-1' }),
      },
    })
    const { container } = render(<PodBoard game={game} />)
    const shell = container.querySelector('.pod-board')
    expect(shell?.classList.contains('pod-board--bottom-full')).toBe(false)
    expect(container.querySelectorAll('.pod-cell--empty').length).toBe(0)
  })

  it('solo rotula el divisor Oponentes/Tu lado cuando la fila inferior es toda mía', () => {
    const threePlayers = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
      ],
    })
    const three = render(<PodBoard game={threePlayers} />)
    expect(three.container.querySelector('.board-shell-divider.with-labels')).not.toBeNull()
    three.unmount()

    const four = render(<PodBoard game={fourPlayerGame()} />)
    expect(four.container.querySelector('.board-shell-divider.with-labels')).toBeNull()
    four.unmount()
  })

  it('hides orphan column dividers when a row collapses (2 players)', () => {
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      ],
    })
    const { container } = render(<PodBoard game={game} />)
    const shell = container.querySelector('.pod-board')
    expect(shell?.classList.contains('pod-board--bottom-full')).toBe(true)
    expect(shell?.classList.contains('pod-board--top-full')).toBe(true)
    expect(container.querySelectorAll('.board-shell-col-divider').length).toBe(0)
  })

  it('renders the bottom-right opponent mirrored with opponent role (not player)', () => {
    const game = fourPlayerGame()
    const { container } = render(<PodBoard game={game} />)
    // Clockwise from p1 at BL in [p1, p2, p3, p4] (XMage reverse turn order): BL=p1, TL=p4, TR=p3, BR=p2
    const brZone = container.querySelector('[data-quadrant-seat="br"] .board-zone[data-player-id="p2"]')
    expect(brZone).not.toBeNull()
    expect(brZone?.classList.contains('opponent-zone')).toBe(true)
    expect(brZone?.classList.contains('player-zone')).toBe(false)
    expect(brZone?.classList.contains('zone-bottom')).toBe(true)
    expect(brZone?.classList.contains('mirrored')).toBe(true)
  })

  it('marks empty-board zones so the status row stays visible (avatar/hand/resources)', () => {    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({
          playerId: 'p2',
          name: 'Bob',
          commandList: [],
          battlefield: {
            'land-1': makePermanent({ name: 'Forest', cardTypes: ['Land'], parentId: 'land-1' }),
          },
        }),
      ],
    })
    const { container } = render(<PodBoard game={game} />)
    const aliceZone = container.querySelector('.board-zone[data-player-id="p1"]')
    expect(aliceZone?.classList.contains('zone-empty')).toBe(true)
    const bobZone = container.querySelector('.board-zone[data-player-id="p2"]')
    expect(bobZone?.classList.contains('zone-empty')).toBe(false)
    expect(bobZone?.classList.contains('no-creatures')).toBe(true)
    // la status row del tablero vacío sigue renderizada
    expect(aliceZone?.querySelector('.bz-status-row')).not.toBeNull()
    expect(aliceZone?.querySelector('.player-info-bar')).not.toBeNull()
  })

  it('keeps both bands rendered on empty-board zones (no collapse until first card)', () => {
    const boardZoneCss = readFileSync(join(process.cwd(), 'src/board/BoardZone.css'), 'utf8')
    const boardZoneRules = boardZoneCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(boardZoneRules).not.toMatch(/zone-empty[^{}]*\{[^}]*display\s*:/)
    expect(boardZoneCss).not.toContain('0px 0px auto')
    expect(boardZoneCss).not.toContain('auto 0px 0px')
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
      ],
    })
    const { container } = render(<PodBoard game={game} />)
    const aliceZone = container.querySelector('.board-zone[data-player-id="p1"]')
    expect(aliceZone?.classList.contains('zone-empty')).toBe(true)
    expect(aliceZone?.querySelector('.bz-permanents-row')).not.toBeNull()
    expect(aliceZone?.querySelector('.bz-creatures-row')).not.toBeNull()
    const bands = aliceZone?.querySelectorAll('.bz-band') ?? []
    expect(bands.length).toBe(2)
    bands.forEach((band) => expect(band.querySelector('.card-slot')).toBeNull())
  })

  it('distinguishes active turn (activePlayerId) from priority on separate quadrants in 4-player pod', () => {
    const game = makeGameView({
      activePlayerId: 'p3',
      activePlayerName: 'Carol',
      priorityPlayerName: 'Bob',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: false, hasPriority: false, life: 40, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', isActive: false, hasPriority: true, life: 40, commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', isActive: true, hasPriority: false, life: 40, commandList: [] }),
        makePlayer({ playerId: 'p4', name: 'Dave', isActive: false, hasPriority: false, life: 40, commandList: [] }),
      ],
    })
    const { getByTestId, queryByTestId } = render(<PodBoard game={game} />)

    const carol = getByTestId('pod-quadrant-p3')
    expect(carol.classList.contains('pod-cell--active-turn')).toBe(true)
    expect(carol.classList.contains('pod-cell--priority')).toBe(false)
    expect(carol.getAttribute('data-active-turn')).toBe('true')
    expect(carol.hasAttribute('data-has-priority')).toBe(false)
    expect(getByTestId('pod-turn-highlight-p3')).not.toBeNull()
    expect(getByTestId('pod-turn-badge-p3')).not.toBeNull()
    expect(queryByTestId('pod-priority-highlight-p3')).toBeNull()

    const bob = getByTestId('pod-quadrant-p2')
    expect(bob.classList.contains('pod-cell--priority')).toBe(true)
    expect(bob.classList.contains('pod-cell--active-turn')).toBe(false)
    expect(bob.getAttribute('data-has-priority')).toBe('true')
    expect(bob.hasAttribute('data-active-turn')).toBe(false)
    expect(getByTestId('pod-priority-highlight-p2')).not.toBeNull()
    expect(getByTestId('pod-priority-badge-p2')).not.toBeNull()
    expect(queryByTestId('pod-turn-highlight-p2')).toBeNull()

    for (const idleId of ['p1', 'p4']) {
      const cell = getByTestId(`pod-quadrant-${idleId}`)
      expect(cell.classList.contains('pod-cell--active-turn')).toBe(false)
      expect(cell.classList.contains('pod-cell--priority')).toBe(false)
      expect(queryByTestId(`pod-turn-highlight-${idleId}`)).toBeNull()
      expect(queryByTestId(`pod-priority-highlight-${idleId}`)).toBeNull()
    }
  })

  it('renders both highlight boxes simultaneously when active turn and priority fall on the same quadrant', () => {
    vi.useFakeTimers()
    try {
      const game = fourPlayerGame({
        activePlayerId: 'p1',
        activePlayerName: 'Alice',
        priorityPlayerName: 'Alice',
      })
      const { getByTestId, rerender } = render(<PodBoard game={game} />)

      const alice = getByTestId('pod-quadrant-p1')
      expect(alice.classList.contains('pod-cell--active-turn')).toBe(true)
      expect(alice.classList.contains('pod-cell--priority')).toBe(true)
      expect(alice.getAttribute('data-active-turn')).toBe('true')
      expect(alice.getAttribute('data-has-priority')).toBe('true')
      expect(getByTestId('pod-turn-highlight-p1')).not.toBeNull()
      expect(getByTestId('pod-priority-highlight-p1')).not.toBeNull()
      expect(getByTestId('pod-turn-badge-p1')).not.toBeNull()
      expect(getByTestId('pod-priority-badge-p1')).not.toBeNull()

      // Same simultaneous state on an opponent quadrant (bottom-right) after debounce settles
      const daveBoth = makeGameView({
        activePlayerId: 'p4',
        activePlayerName: 'Dave',
        priorityPlayerName: 'Dave',
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: false, hasPriority: false, life: 40, commandList: [] }),
          makePlayer({ playerId: 'p2', name: 'Bob', isActive: false, hasPriority: false, life: 40, commandList: [] }),
          makePlayer({ playerId: 'p3', name: 'Carol', isActive: false, hasPriority: false, life: 40, commandList: [] }),
          makePlayer({ playerId: 'p4', name: 'Dave', isActive: true, hasPriority: true, life: 40, commandList: [] }),
        ],
      })
      rerender(<PodBoard game={daveBoth} />)
      act(() => {
        vi.advanceTimersByTime(PRIORITY_HIGHLIGHT_DEBOUNCE_MS)
      })
      const dave = getByTestId('pod-quadrant-p4')
      expect(dave.classList.contains('pod-cell--active-turn')).toBe(true)
      expect(dave.classList.contains('pod-cell--priority')).toBe(true)
      expect(getByTestId('pod-turn-highlight-p4')).not.toBeNull()
      expect(getByTestId('pod-priority-highlight-p4')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps all 4 player quadrants in fixed positions as activePlayerId and priority change across turns', () => {
    vi.useFakeTimers()
    try {
      const seatsOf = (root: HTMLElement) => ({
        tl: root.querySelector('[data-quadrant-seat="tl"]')?.getAttribute('data-testid'),
        tr: root.querySelector('[data-quadrant-seat="tr"]')?.getAttribute('data-testid'),
        bl: root.querySelector('[data-quadrant-seat="bl"]')?.getAttribute('data-testid'),
        br: root.querySelector('[data-quadrant-seat="br"]')?.getAttribute('data-testid'),
      })

      const stateFor = (activeId: string, priorityId: string) =>
        makeGameView({
          activePlayerId: activeId,
          players: [
            makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: activeId === 'p1', hasPriority: priorityId === 'p1', commandList: [] }),
            makePlayer({ playerId: 'p2', name: 'Bob', isActive: activeId === 'p2', hasPriority: priorityId === 'p2', commandList: [] }),
            makePlayer({ playerId: 'p3', name: 'Carol', isActive: activeId === 'p3', hasPriority: priorityId === 'p3', commandList: [] }),
            makePlayer({ playerId: 'p4', name: 'Dave', isActive: activeId === 'p4', hasPriority: priorityId === 'p4', commandList: [] }),
          ],
        })

      const { container, rerender, getByTestId } = render(<PodBoard game={stateFor('p1', 'p1')} />)
      const initialSeats = seatsOf(container)
      // True XMage turn order (reverse of [p1,p2,p3,p4] = p4->p3->p2->p1) clockwise from p1:
      // BL=p1 (me), TL=p4 (next), TR=p3 (2nd), BR=p2 (acts right before me)
      expect(initialSeats).toEqual({
        tl: 'pod-quadrant-p4',
        tr: 'pod-quadrant-p3',
        bl: 'pod-quadrant-p1',
        br: 'pod-quadrant-p2',
      })

      for (const [activeId, priorityId] of [
        ['p2', 'p1'],
        ['p3', 'p4'],
        ['p4', 'p4'],
      ] as const) {
        rerender(<PodBoard game={stateFor(activeId, priorityId)} />)
        if (priorityId !== 'p1') {
          act(() => {
            vi.advanceTimersByTime(PRIORITY_HIGHLIGHT_DEBOUNCE_MS)
          })
        }
        expect(seatsOf(container)).toEqual(initialSeats)
        expect(getByTestId(`pod-quadrant-${activeId}`).getAttribute('data-active-turn')).toBe('true')
        expect(getByTestId(`pod-quadrant-${priorityId}`).getAttribute('data-has-priority')).toBe('true')
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('debounces rapid bot priority passes (~175ms) without strobing while keeping human priority instant', () => {
    vi.useFakeTimers()
    try {
      const stateWithPriority = (priorityId: string | null) =>
        makeGameView({
          activePlayerId: 'p2',
          players: [
            makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, hasPriority: priorityId === 'p1', commandList: [] }),
            makePlayer({ playerId: 'p2', name: 'Bob', isActive: true, hasPriority: priorityId === 'p2', commandList: [] }),
            makePlayer({ playerId: 'p3', name: 'Carol', hasPriority: priorityId === 'p3', commandList: [] }),
            makePlayer({ playerId: 'p4', name: 'Dave', hasPriority: priorityId === 'p4', commandList: [] }),
          ],
        })

      // Starts on human p1; moving to fast bots clears p1 right away without flashing rapid bots
      const { getByTestId, rerender } = render(<PodBoard game={stateWithPriority('p1')} />)
      expect(getByTestId('pod-quadrant-p1').getAttribute('data-has-priority')).toBe('true')

      rerender(<PodBoard game={stateWithPriority('p2')} />)
      expect(getByTestId('pod-quadrant-p1').hasAttribute('data-has-priority')).toBe(false)
      expect(getByTestId('pod-quadrant-p2').hasAttribute('data-has-priority')).toBe(false)

      act(() => {
        vi.advanceTimersByTime(80)
      })
      rerender(<PodBoard game={stateWithPriority('p3')} />)
      act(() => {
        vi.advanceTimersByTime(80)
      })
      rerender(<PodBoard game={stateWithPriority('p4')} />)
      act(() => {
        vi.advanceTimersByTime(80)
      })

      // Still below 175ms on p4: neither p2, p3 nor p4 flashed yet
      expect(getByTestId('pod-quadrant-p2').hasAttribute('data-has-priority')).toBe(false)
      expect(getByTestId('pod-quadrant-p3').hasAttribute('data-has-priority')).toBe(false)
      expect(getByTestId('pod-quadrant-p4').hasAttribute('data-has-priority')).toBe(false)

      // Once p4 holds for the full debounce window, highlight settles cleanly on p4
      act(() => {
        vi.advanceTimersByTime(PRIORITY_HIGHLIGHT_DEBOUNCE_MS)
      })
      expect(getByTestId('pod-quadrant-p4').getAttribute('data-has-priority')).toBe('true')

      // Moving to p2 briefly then jumping to human p1: human highlights immediately at 0ms
      rerender(<PodBoard game={stateWithPriority('p2')} />)
      act(() => {
        vi.advanceTimersByTime(50)
      })
      expect(getByTestId('pod-quadrant-p2').hasAttribute('data-has-priority')).toBe(false)

      rerender(<PodBoard game={stateWithPriority('p1')} />)
      expect(getByTestId('pod-quadrant-p1').getAttribute('data-has-priority')).toBe('true')
      expect(getByTestId('pod-quadrant-p4').hasAttribute('data-has-priority')).toBe(false)

      // Pending opponent timer was cancelled so p2 never overwrites human priority
      act(() => {
        vi.advanceTimersByTime(PRIORITY_HIGHLIGHT_DEBOUNCE_MS * 2)
      })
      expect(getByTestId('pod-quadrant-p1').getAttribute('data-has-priority')).toBe('true')
      expect(getByTestId('pod-quadrant-p2').hasAttribute('data-has-priority')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders turn and priority highlights cleanly across 2-player and 3-player pod states', () => {
    const twoPlayer = makeGameView({
      activePlayerId: 'p2',
      priorityPlayerName: 'Alice',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, hasPriority: true, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', isActive: true, hasPriority: false, commandList: [] }),
      ],
    })
    const twoView = render(<PodBoard game={twoPlayer} />)
    expect(twoView.getByTestId('pod-quadrant-p2').getAttribute('data-active-turn')).toBe('true')
    expect(twoView.getByTestId('pod-quadrant-p1').getAttribute('data-has-priority')).toBe('true')
    twoView.unmount()

    const threePlayer = makeGameView({
      activePlayerId: 'p3',
      priorityPlayerName: 'Bob',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, hasPriority: false, commandList: [] }),
        makePlayer({ playerId: 'p2', name: 'Bob', hasPriority: true, commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', isActive: true, hasPriority: false, commandList: [] }),
      ],
    })
    const threeView = render(<PodBoard game={threePlayer} />)
    expect(threeView.getByTestId('pod-quadrant-p3').getAttribute('data-active-turn')).toBe('true')
    expect(threeView.getByTestId('pod-quadrant-p2').getAttribute('data-has-priority')).toBe('true')
    expect(threeView.getByTestId('seat-phase-stops-p2')).toBeTruthy()
    expect(threeView.getByTestId('seat-phase-stops-p3')).toBeTruthy()
    expect(threeView.getByTestId('seat-phase-stops-p1')).toBeTruthy()
    expect(threeView.getByTestId('seat-stop-p1-main1').getAttribute('data-stop-state')).toBe('locked')
    expect(threeView.getByTestId('seat-stop-p1-main2').getAttribute('data-stop-state')).toBe('locked')
    expect(threeView.getByTestId('seat-stop-p2-endStep').getAttribute('data-stop-state')).toBe('locked')
    expect(threeView.getByTestId('pod-quadrant-p1').hasAttribute('data-active-turn')).toBe(false)
    expect(threeView.getByTestId('pod-quadrant-p1').hasAttribute('data-has-priority')).toBe(false)
  })

  it('supports priorityPlayerId on GameView, suppresses highlights for defeated seats, and keeps zero animations under html.fx-off', () => {
    const twoHeadedCss = readFileSync(join(process.cwd(), 'src/board/TwoHeadedBoard.css'), 'utf8')
    const strippedCss = twoHeadedCss.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of strippedCss.matchAll(/\banimation\s*:\s*([^;]+);/g)) {
      expect(m[1].trim()).toBe('none')
    }
    for (const m of strippedCss.matchAll(/\btransition\s*:\s*([^;]+);/g)) {
      expect(m[1].trim()).toBe('none')
    }
    expect(twoHeadedCss).toContain('html.fx-off')

    document.documentElement.classList.add('fx-off')
    try {
      const game = makeGameView({
        activePlayerId: 'p2',
        players: [
          makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [] }),
          makePlayer({ playerId: 'p2', name: 'Bob', hasLeft: true, life: 0, commandList: [] }),
          makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
          makePlayer({ playerId: 'p4', name: 'Dave', commandList: [] }),
        ],
      }) as GameView & { priorityPlayerId?: string }
      game.priorityPlayerId = 'p3'

      const { getByTestId, queryByTestId } = render(<PodBoard game={game} />)
      // Defeated player p2 does not show turn highlight
      expect(getByTestId('pod-quadrant-p2').hasAttribute('data-active-turn')).toBe(false)
      expect(queryByTestId('pod-turn-highlight-p2')).toBeNull()
      // Priority via priorityPlayerId highlights p3 cleanly under fx-off
      expect(getByTestId('pod-quadrant-p3').getAttribute('data-has-priority')).toBe('true')
      expect(getByTestId('pod-priority-highlight-p3')).not.toBeNull()
    } finally {
      document.documentElement.classList.remove('fx-off')
    }
  })

  it('sorts front row (creatures, planeswalkers/sagas/battles, non-mana artifacts/enchantments) and splits rear row into Lands and Mana Rocks', () => {
    const idsIn = (el: Element | null) =>
      Array.from(el?.querySelectorAll('[data-card-id]') ?? []).map((n) => n.getAttribute('data-card-id') ?? '')

    const richBattlefield = {
      'land-1': makePermanent({ id: 'land-1', name: 'Command Tower', cardTypes: ['Land'], rules: ['{T}: Add one mana of any color.'] }),
      'land-2': makePermanent({ id: 'land-2', name: 'Seat of the Synod', cardTypes: ['Artifact', 'Land'], rules: ['{T}: Add {U}.'] }),
      'rock-1': makePermanent({ id: 'rock-1', name: 'Sol Ring', cardTypes: ['Artifact'], rules: ['{T}: Add {C}{C}.'] }),
      'rock-2': makePermanent({ id: 'rock-2', name: 'Arcane Signet', cardTypes: ['Artifact'], rules: ["{T}: Add one mana of any color in your commander's color identity."] }),
      'creature-1': makePermanent({ id: 'creature-1', name: 'Birds of Paradise', cardTypes: ['Creature'], power: '0', toughness: '1', rules: ['{T}: Add one mana of any color.'] }),
      'creature-2': makePermanent({ id: 'creature-2', name: 'Dryad Arbor', cardTypes: ['Creature', 'Land'], power: '1', toughness: '1' }),
      'art-1': makePermanent({ id: 'art-1', name: 'Panharmonicon', cardTypes: ['Artifact'], rules: ['If an artifact or creature entering causes a triggered ability...'] }),
      'ench-1': makePermanent({ id: 'ench-1', name: 'Rhystic Study', cardTypes: ['Enchantment'], rules: ['Whenever an opponent casts a spell...'] }),
      'pw-1': makePermanent({ id: 'pw-1', name: 'Jace, the Mind Sculptor', cardTypes: ['Planeswalker'] }),
      'saga-1': makePermanent({ id: 'saga-1', name: 'The Akroan War', cardTypes: ['Enchantment', 'Saga'] }),
      'battle-1': makePermanent({ id: 'battle-1', name: 'Invasion of Zendikar', cardTypes: ['Battle', 'Siege'] }),
    }

    const oppBattlefield = {
      'opp-land': makePermanent({ id: 'opp-land', name: 'Forest', cardTypes: ['Land'] }),
      'opp-rock': makePermanent({ id: 'opp-rock', name: 'Fellwar Stone', cardTypes: ['Artifact'], rules: ['{T}: Add one mana of any color.'] }),
      'opp-ench': makePermanent({ id: 'opp-ench', name: 'Smothering Tithe', cardTypes: ['Enchantment'], rules: ['Whenever an opponent draws a card...'] }),
      'opp-cr': makePermanent({ id: 'opp-cr', name: 'Llanowar Elves', cardTypes: ['Creature'], power: '1', toughness: '1' }),
    }

    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, commandList: [], battlefield: richBattlefield }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [], battlefield: oppBattlefield }),
        makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
        makePlayer({ playerId: 'p4', name: 'Dave', commandList: [] }),
      ],
    })

    const { getByTestId } = render(<PodBoard game={game} />)

    const myZone = getByTestId('pod-quadrant-p1').querySelector('.board-zone')!
    const myFront = myZone.querySelector('.bz-creatures-row')!
    const myRear = myZone.querySelector('.bz-permanents-row')!

    // Front row: creatures, non-mana artifacts/enchantments, planeswalkers/sagas/battles
    expect(idsIn(myFront.querySelector('.creatures-band'))).toEqual(['creature-1', 'creature-2'])
    expect(idsIn(myFront.querySelector('[data-testid="nonmana-others-band"]'))).toEqual(['art-1', 'ench-1'])
    expect(idsIn(myFront.querySelector('.bz-marquee'))).toEqual(['pw-1', 'saga-1', 'battle-1'])

    // Rear row: split side-by-side into [Lands] and [Mana Rocks], never mixed
    const myLands = myRear.querySelector('[data-testid="lands-band"]')!
    const myRocks = myRear.querySelector('[data-testid="mana-rocks-band"]')!
    expect(myLands).not.toBeNull()
    expect(myRocks).not.toBeNull()
    expect(myLands.compareDocumentPosition(myRocks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(myRocks.classList.contains('bz-mana-rocks-split')).toBe(true)
    expect(idsIn(myLands)).toEqual(['land-1', 'land-2'])
    expect(idsIn(myRocks)).toEqual(['rock-1', 'rock-2'])

    // Opponent quadrant follows the exact same separation
    const bobZone = getByTestId('pod-quadrant-p2').querySelector('.board-zone')!
    expect(idsIn(bobZone.querySelector('.bz-creatures-row .creatures-band'))).toEqual(['opp-cr'])
    expect(idsIn(bobZone.querySelector('.bz-creatures-row [data-testid="nonmana-others-band"]'))).toEqual(['opp-ench'])
    expect(idsIn(bobZone.querySelector('.bz-permanents-row [data-testid="lands-band"]'))).toEqual(['opp-land'])
    expect(idsIn(bobZone.querySelector('.bz-permanents-row [data-testid="mana-rocks-band"]'))).toEqual(['opp-rock'])
  })

  it('handles mana-rocks-only rear row and targets the correct Pod row for mana rocks vs non-mana artifacts', () => {
    const game = makeGameView({
      activePlayerId: 'p1',
      players: [
        makePlayer({
          playerId: 'p1',
          name: 'Alice',
          controlled: true,
          commandList: [],
          battlefield: {
            'rock-1': makePermanent({ id: 'rock-1', name: 'Sol Ring', cardTypes: ['Artifact'], rules: ['{T}: Add {C}{C}.'] }),
            'ench-1': makePermanent({ id: 'ench-1', name: 'Rhystic Study', cardTypes: ['Enchantment'] }),
          },
        }),
        makePlayer({ playerId: 'p2', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p3', name: 'Carol', commandList: [] }),
      ],
    })

    const rockTarget = render(<PodBoard game={game} targetIds={['rock-1']} />)
    const alice1 = rockTarget.getByTestId('pod-quadrant-p1').querySelector('.board-zone')!
    expect(alice1.classList.contains('no-creatures')).toBe(false)
    expect(alice1.querySelector('[data-testid="lands-band"]')).toBeNull()
    const rocksBand = alice1.querySelector('[data-testid="mana-rocks-band"]')!
    expect(rocksBand).not.toBeNull()
    expect(rocksBand.classList.contains('permanents-band')).toBe(true)
    expect(alice1.querySelector('.bz-permanents-row')?.classList.contains('target-zone')).toBe(true)
    expect(alice1.querySelector('.bz-creatures-row')?.classList.contains('target-zone')).toBe(false)
    rockTarget.unmount()

    const enchTarget = render(<PodBoard game={game} targetIds={['ench-1']} />)
    const alice2 = enchTarget.getByTestId('pod-quadrant-p1').querySelector('.board-zone')!
    expect(alice2.querySelector('.bz-permanents-row')?.classList.contains('target-zone')).toBe(false)
    expect(alice2.querySelector('.bz-creatures-row')?.classList.contains('target-zone')).toBe(true)
  })

  it('orders 4-player and 3-player pod quadrants clockwise in true XMage turn order regardless of local player index', () => {
    const seatsOf = (root: HTMLElement) => ({
      tl: root.querySelector('[data-quadrant-seat="tl"]')?.getAttribute('data-testid'),
      tr: root.querySelector('[data-quadrant-seat="tr"]')?.getAttribute('data-testid'),
      bl: root.querySelector('[data-quadrant-seat="bl"]')?.getAttribute('data-testid'),
      br: root.querySelector('[data-quadrant-seat="br"]')?.getAttribute('data-testid'),
    })

    // Server list [Bob, Alice(me), Dave, Carol] -> XMage turn order is [Carol, Dave, Alice(me), Bob]
    // Clockwise from Alice: BL=Alice, TL=Bob, TR=Carol, BR=Dave
    const fourMixed = makeGameView({
      activePlayerId: 'p-alice',
      players: [
        makePlayer({ playerId: 'p-bob', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
      ],
    })
    expect(podQuadrantOrder(fourMixed.players).map((p) => p?.playerId)).toEqual([
      'p-bob',
      'p-carol',
      'p-alice',
      'p-dave',
    ])
    const fourView = render(<PodBoard game={fourMixed} />)
    expect(seatsOf(fourView.container)).toEqual({
      bl: 'pod-quadrant-p-alice',
      tl: 'pod-quadrant-p-bob',
      tr: 'pod-quadrant-p-carol',
      br: 'pod-quadrant-p-dave',
    })
    // Every quadrant (local player AND all opponents) renders its compact phase stop bar
    expect(fourView.getByTestId('pod-quadrant-p-bob').querySelector('[data-testid="seat-phase-stops-p-bob"]')).not.toBeNull()
    expect(fourView.getByTestId('pod-quadrant-p-carol').querySelector('[data-testid="seat-phase-stops-p-carol"]')).not.toBeNull()
    expect(fourView.getByTestId('pod-quadrant-p-dave').querySelector('[data-testid="seat-phase-stops-p-dave"]')).not.toBeNull()
    expect(fourView.getByTestId('pod-quadrant-p-alice').querySelector('[data-testid="seat-phase-stops-p-alice"]')).not.toBeNull()
    expect(fourView.getByTestId('seat-stop-p-alice-main1').getAttribute('data-stop-state')).toBe('locked')
    expect(fourView.getByTestId('seat-stop-p-alice-main2').getAttribute('data-stop-state')).toBe('locked')
    expect(fourView.getByTestId('seat-stop-p-bob-endStep').getAttribute('data-stop-state')).toBe('locked')
    fourView.unmount()

    // 3-player pod [Bob, Alice(me), Carol] -> XMage turn order is [Carol, Alice(me), Bob]
    // Clockwise from Alice: BL=Alice, TL=Bob (next), TR=Carol (acts before Alice), BR=empty
    const threeMixed = makeGameView({
      activePlayerId: 'p-alice',
      players: [
        makePlayer({ playerId: 'p-bob', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
      ],
    })
    const threeView = render(<PodBoard game={threeMixed} />)
    expect(seatsOf(threeView.container)).toEqual({
      bl: 'pod-quadrant-p-alice',
      tl: 'pod-quadrant-p-bob',
      tr: 'pod-quadrant-p-carol',
      br: 'pod-quadrant-empty-br',
    })
    expect(threeView.container.querySelector('.pod-board')?.classList.contains('pod-board--bottom-full')).toBe(true)
    threeView.unmount()

    // 4-player pod with 1 eliminated player drops to 3 active players ->
    // local player occupies full lower half (br=undefined) and two active opponents split upper half clockwise
    const threeAliveOfFour = makeGameView({
      activePlayerId: 'p-alice',
      players: [
        makePlayer({ playerId: 'p-bob', name: 'Bob', hasLeft: true, life: 0, commandList: [] }),
        makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
      ],
    })
    expect(podQuadrantOrder(threeAliveOfFour.players).map((p) => p?.playerId)).toEqual([
      'p-carol',
      'p-dave',
      'p-alice',
      undefined,
    ])
    const threeAliveView = render(<PodBoard game={threeAliveOfFour} />)
    expect(threeAliveView.container.querySelector('.pod-board')?.classList.contains('pod-board--bottom-full')).toBe(true)
    expect(threeAliveView.getByTestId('pod-quadrant-p-carol').getAttribute('data-quadrant-row')).toBe('top')
    expect(threeAliveView.getByTestId('pod-quadrant-p-dave').getAttribute('data-quadrant-row')).toBe('top')
    expect(threeAliveView.getByTestId('pod-quadrant-p-alice').getAttribute('data-quadrant-row')).toBe('bottom')
    expect(threeAliveView.getByTestId('pod-quadrant-p-bob').getAttribute('data-quadrant-row')).toBe('top')
    threeAliveView.unmount()

    // Relative 3-player layout holds for any other viewing player (e.g. Carol viewing when Bob is out):
    // Carol -> Dave -> Alice clockwise -> BL=Carol, TL=Dave, TR=Alice
    const threeAliveCarolView = makeGameView({
      activePlayerId: 'p-alice',
      players: [
        makePlayer({ playerId: 'p-bob', name: 'Bob', hasLeft: true, life: 0, commandList: [] }),
        makePlayer({ playerId: 'p-alice', name: 'Alice', isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', controlled: true, commandList: [] }),
      ],
    })
    expect(podQuadrantOrder(threeAliveCarolView.players).map((p) => p?.playerId)).toEqual([
      'p-dave',
      'p-alice',
      'p-carol',
      undefined,
    ])

    // Spectator view with 3 active of 4 players also uses full lower row + 2 upper opponents in turn order
    const threeAliveSpectator = makeGameView({
      activePlayerId: 'p-alice',
      players: [
        makePlayer({ playerId: 'p-bob', name: 'Bob', hasLeft: true, life: 0, commandList: [] }),
        makePlayer({ playerId: 'p-alice', name: 'Alice', isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
      ],
    })
    expect(podQuadrantOrder(threeAliveSpectator.players).map((p) => p?.playerId)).toEqual([
      'p-dave',
      'p-alice',
      'p-carol',
      undefined,
    ])
  })

  it('lays out the remaining opponent above the local player (top/bottom) when a pod drops to 2 active players', () => {
    const seatsOf = (root: HTMLElement) => ({
      tl: root.querySelector('[data-quadrant-seat="tl"]')?.getAttribute('data-testid'),
      tr: root.querySelector('[data-quadrant-seat="tr"]')?.getAttribute('data-testid'),
      bl: root.querySelector('[data-quadrant-seat="bl"]')?.getAttribute('data-testid'),
      br: root.querySelector('[data-quadrant-seat="br"]')?.getAttribute('data-testid'),
    })

    // 4-player pod where Bob and Carol are eliminated and only Alice (me) and Dave remain active
    // (previously Dave sat in br side-by-side beside Alice).
    const twoRemaining = makeGameView({
      activePlayerId: 'p-alice',
      players: [
        makePlayer({ playerId: 'p-bob', name: 'Bob', hasLeft: true, life: 0, commandList: [] }),
        makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', hasLeft: true, life: 0, commandList: [] }),
      ],
    })
    expect(podQuadrantOrder(twoRemaining.players).map((p) => p?.playerId)).toEqual([
      'p-dave',
      'p-bob',
      'p-alice',
      undefined,
    ])
    const view = render(<PodBoard game={twoRemaining} />)
    expect(seatsOf(view.container)).toEqual({
      tl: 'pod-quadrant-p-dave',
      tr: 'pod-quadrant-p-bob',
      bl: 'pod-quadrant-p-alice',
      br: 'pod-quadrant-empty-br',
    })
    // Remaining opponent Dave is in the top row above Alice; Alice spans full bottom row
    expect(view.getByTestId('pod-quadrant-p-dave').getAttribute('data-quadrant-row')).toBe('top')
    expect(view.getByTestId('pod-quadrant-p-alice').getAttribute('data-quadrant-row')).toBe('bottom')
    expect(view.container.querySelector('.pod-board')?.classList.contains('pod-board--bottom-full')).toBe(true)
    // Eliminated players remain accessible as collapsed seats inside the top row
    expect(view.getByTestId('pod-quadrant-p-bob').getAttribute('data-quadrant-row')).toBe('top')
    expect(view.getByTestId('pod-quadrant-p-carol').getAttribute('data-quadrant-row')).toBe('top')
    view.unmount()

    // 3-player pod dropping to 2 active players (Alice + Carol, Bob eliminated)
    const threeDroppedToTwo = makeGameView({
      activePlayerId: 'p-alice',
      players: [
        makePlayer({ playerId: 'p-bob', name: 'Bob', hasLeft: true, life: 0, commandList: [] }),
        makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
      ],
    })
    const view3 = render(<PodBoard game={threeDroppedToTwo} />)
    expect(seatsOf(view3.container)).toEqual({
      tl: 'pod-quadrant-p-carol',
      tr: 'pod-quadrant-p-bob',
      bl: 'pod-quadrant-p-alice',
      br: 'pod-quadrant-empty-br',
    })
    expect(view3.getByTestId('pod-quadrant-p-carol').getAttribute('data-quadrant-row')).toBe('top')
    expect(view3.container.querySelector('.pod-board')?.classList.contains('pod-board--bottom-full')).toBe(true)
    view3.unmount()
  })

  it('focuses a seat to full board, switches across other clockwise seats, and returns to 4-Box Pod cleanly', () => {
    setLanguage('en')
    const seatsOf = (root: HTMLElement) => ({
      tl: root.querySelector('[data-quadrant-seat="tl"]')?.getAttribute('data-testid'),
      tr: root.querySelector('[data-quadrant-seat="tr"]')?.getAttribute('data-testid'),
      bl: root.querySelector('[data-quadrant-seat="bl"]')?.getAttribute('data-testid'),
      br: root.querySelector('[data-quadrant-seat="br"]')?.getAttribute('data-testid'),
    })
    const onPlayableClick = vi.fn()
    const onTargetClick = vi.fn()

    // Server order [Bob, Alice(me), Dave, Carol] -> Clockwise from Alice:
    // BL=Alice, TL=Bob, TR=Carol, BR=Dave
    const game = makeGameView({
      activePlayerId: 'p-bob',
      players: [
        makePlayer({
          playerId: 'p-bob',
          name: 'Bob',
          isActive: true,
          commandList: [],
          battlefield: {
            'bob-sol': makePermanent({ id: 'bob-sol', name: 'Sol Ring', cardTypes: ['Artifact'], rules: ['{T}: Add {C}{C}.'] }),
          },
        }),
        makePlayer({
          playerId: 'p-alice',
          name: 'Alice',
          controlled: true,
          commandList: [],
          battlefield: {
            'alice-elf': makePermanent({ id: 'alice-elf', name: 'Llanowar Elves', cardTypes: ['Creature'], power: '1', toughness: '1' }),
          },
        }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
      ],
    })

    const { container, getByTestId, queryByTestId, unmount } = render(
      <PodBoard
        game={game}
        playableIds={['alice-elf']}
        onPlayableClick={onPlayableClick}
        targetIds={['p-carol', 'bob-sol']}
        onTargetClick={onTargetClick}
      />,
    )

    // 1. Every seat header has a focus toggle button in 4-box view and switcher bar is hidden
    expect(queryByTestId('pod-seat-switcher')).toBeNull()
    for (const id of ['p-alice', 'p-bob', 'p-carol', 'p-dave']) {
      const btn = getByTestId(`seat-focus-${id}`)
      expect(btn.getAttribute('aria-pressed')).toBe('false')
    }
    const initialSeats = seatsOf(container)

    // 2. Focus Bob (TL): Bob expands to full Pod board, other rows/cells hide, clockwise quadrant attributes stay unchanged
    fireEvent.click(getByTestId('seat-focus-p-bob'))
    expect(container.querySelector('.pod-board')?.classList.contains('pod-board--focused')).toBe(true)
    expect(getByTestId('seat-focus-p-bob').getAttribute('aria-pressed')).toBe('true')
    expect(getByTestId('pod-quadrant-p-bob').classList.contains('pod-cell--focused')).toBe(true)
    expect(getByTestId('pod-quadrant-p-bob').getAttribute('data-seat-focused')).toBe('true')
    expect(getByTestId('pod-quadrant-p-alice').classList.contains('pod-cell--unfocused')).toBe(true)
    expect(getByTestId('pod-quadrant-p-carol').classList.contains('pod-cell--unfocused')).toBe(true)
    expect(getByTestId('pod-quadrant-p-dave').classList.contains('pod-cell--unfocused')).toBe(true)
    expect(container.querySelector('.pod-row--bottom')?.classList.contains('pod-row--hidden')).toBe(true)
    expect(container.querySelectorAll('.board-shell-col-divider').length).toBe(0)
    expect(seatsOf(container)).toEqual(initialSeats)

    // Focused seat still keeps per-seat phase stop bar and card target click interactive
    expect(getByTestId('seat-phase-stops-p-bob')).not.toBeNull()
    const solSlot = container.querySelector('[data-card-id="bob-sol"]') as HTMLElement
    fireEvent.click(solSlot)
    expect(onTargetClick).toHaveBeenCalledWith('bob-sol')

    // 3. Switcher shows "4-Box Pod" + all OTHER players in clockwise pod order (Alice -> Carol -> Dave)
    const switcher = getByTestId('pod-seat-switcher')
    expect(switcher).not.toBeNull()
    expect(getByTestId('pod-focus-4box').textContent).toContain('4-Box Pod')
    expect(queryByTestId('pod-quick-switch-p-bob')).toBeNull()
    const quickBtns = Array.from(switcher.querySelectorAll('[data-testid^="pod-quick-switch-"]')).map((el) =>
      el.getAttribute('data-testid'),
    )
    expect(quickBtns).toEqual([
      'pod-quick-switch-p-alice',
      'pod-quick-switch-p-carol',
      'pod-quick-switch-p-dave',
    ])

    // Unfocused player target (Carol) highlights on quick-switch pill and fires onTargetClick
    expect(getByTestId('pod-quick-switch-p-carol').classList.contains('is-targetable')).toBe(true)
    fireEvent.click(getByTestId('pod-quick-switch-p-carol'))
    expect(onTargetClick).toHaveBeenCalledWith('p-carol')
    // Still focused on Bob after firing player target
    expect(getByTestId('pod-quadrant-p-bob').classList.contains('pod-cell--focused')).toBe(true)

    // 4. Clicking another non-targeted seat switches directly to their expanded board (Alice -> local player)
    fireEvent.click(getByTestId('pod-quick-switch-p-alice'))
    expect(getByTestId('pod-quadrant-p-alice').classList.contains('pod-cell--focused')).toBe(true)
    expect(getByTestId('pod-quadrant-p-bob').classList.contains('pod-cell--unfocused')).toBe(true)
    expect(container.querySelector('.pod-row--top')?.classList.contains('pod-row--hidden')).toBe(true)
    expect(container.querySelector('.pod-row--bottom')?.classList.contains('pod-row--hidden')).toBe(false)
    expect(getByTestId('seat-phase-stops-p-alice')).not.toBeNull()

    // Playable card interaction works inside focused local board
    const elfSlot = container.querySelector('[data-card-id="alice-elf"]') as HTMLElement
    fireEvent.click(elfSlot)
    expect(onPlayableClick).toHaveBeenCalledWith('alice-elf')

    // 5. Clicking "4-Box Pod" returns immediately to the 2x2 grid
    fireEvent.click(getByTestId('pod-focus-4box'))
    expect(container.querySelector('.pod-board')?.classList.contains('pod-board--focused')).toBe(false)
    expect(queryByTestId('pod-seat-switcher')).toBeNull()
    expect(container.querySelectorAll('.pod-cell--focused, .pod-cell--unfocused, .pod-row--hidden').length).toBe(0)
    expect(container.querySelectorAll('.board-shell-col-divider').length).toBe(2)
    expect(seatsOf(container)).toEqual(initialSeats)

    // 6. Focus can also be toggled off by clicking the focused seat's own header toggle
    fireEvent.click(getByTestId('seat-focus-p-dave'))
    expect(getByTestId('pod-quadrant-p-dave').classList.contains('pod-cell--focused')).toBe(true)
    fireEvent.click(getByTestId('seat-focus-p-dave'))
    expect(queryByTestId('pod-seat-switcher')).toBeNull()
    expect(container.querySelector('.pod-board')?.classList.contains('pod-board--focused')).toBe(false)

    unmount()
    setLanguage('es')
  })

  it('supports 3-player clockwise quick-switch order and zero animations under html.fx-off when focusing', () => {
    setLanguage('en')
    document.documentElement.classList.add('fx-off')
    try {
      const three = makeGameView({
        activePlayerId: 'p-alice',
        players: [
          makePlayer({ playerId: 'p-bob', name: 'Bob', commandList: [] }),
          makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
          makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
        ],
      })
      const { getByTestId, queryByTestId, container, unmount } = render(<PodBoard game={three} />)
      fireEvent.click(getByTestId('seat-focus-p-bob'))
      const quickBtns = Array.from(
        getByTestId('pod-seat-switcher').querySelectorAll('[data-testid^="pod-quick-switch-"]'),
      ).map((el) => el.getAttribute('data-testid'))
      expect(quickBtns).toEqual(['pod-quick-switch-p-alice', 'pod-quick-switch-p-carol'])
      fireEvent.click(getByTestId('pod-quick-switch-p-carol'))
      expect(getByTestId('pod-quadrant-p-carol').classList.contains('pod-cell--focused')).toBe(true)
      fireEvent.click(getByTestId('pod-focus-4box'))
      expect(queryByTestId('pod-seat-switcher')).toBeNull()
      expect(container.querySelector('.pod-board')?.classList.contains('pod-board--bottom-full')).toBe(true)
      unmount()
    } finally {
      document.documentElement.classList.remove('fx-off')
      setLanguage('es')
    }
  })

  it('places local player focus button directly beside SeatPhaseStopBar inside seat-header-controls above HandBar clearance', () => {
    setLanguage('en')
    const game = makeGameView({
      activePlayerId: 'p-alice',
      myPlayerId: 'p-alice',
      myHand: {
        'h-1': makeCard({ id: 'h-1', name: 'Sol Ring', parentId: 'h-1' }),
      },
      players: [
        makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-bob', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
      ],
    })

    const { getByTestId, queryByTestId, unmount } = render(<PodBoard game={game} />)

    // Local player's focus button sits immediately next to their phase stop bar inside the same non-wrapping group
    const aliceControls = getByTestId('seat-controls-p-alice')
    const aliceStops = getByTestId('seat-phase-stops-p-alice')
    const aliceFocusBtn = getByTestId('seat-focus-p-alice')
    expect(aliceControls.closest('.pz-bottom-row')).not.toBeNull()
    expect(aliceStops.parentElement).toBe(aliceControls)
    expect(aliceFocusBtn.parentElement).toBe(aliceControls)
    expect(aliceStops.nextElementSibling).toBe(aliceFocusBtn)
    expect(aliceFocusBtn.getAttribute('aria-label')).toBe('Focus this board')

    // Opponent focus buttons share the exact same grouping right beside each opponent's SeatPhaseStopBar
    for (const oppId of ['p-bob', 'p-carol', 'p-dave']) {
      expect(getByTestId(`seat-phase-stops-${oppId}`).nextElementSibling).toBe(getByTestId(`seat-focus-${oppId}`))
    }

    // CSS reserves --hand-reserve on the local player quadrant in 4-box & focused Pod views and layers controls above HandBar
    const twoHeadedCss = readFileSync(join(process.cwd(), 'src/board/TwoHeadedBoard.css'), 'utf8')
    expect(twoHeadedCss).toContain('.pod-board:has(.hand-bar) .pod-cell--me > .player-zone')
    expect(twoHeadedCss).toContain('padding-bottom: var(--hand-reserve, 0px)')
    expect(twoHeadedCss).toContain('.pod-board .seat-header-controls')
    const boardZoneCss = readFileSync(join(process.cwd(), 'src/board/BoardZone.css'), 'utf8')
    expect(boardZoneCss).toContain('.seat-header-controls')
    expect(boardZoneCss).toContain('flex-wrap: nowrap')

    // Clicking local focus button focuses Alice; interacting with local 3-state phase stops still works cleanly
    fireEvent.click(aliceFocusBtn)
    expect(getByTestId('pod-quadrant-p-alice').classList.contains('pod-cell--focused')).toBe(true)
    const aliceUpkeep = getByTestId('seat-stop-p-alice-upkeep')
    expect(aliceUpkeep.getAttribute('data-stop-state')).toBe('off')
    fireEvent.click(aliceUpkeep)
    expect(aliceUpkeep.getAttribute('data-stop-state')).toBe('once')
    expect(getByTestId('pod-quadrant-p-alice').classList.contains('pod-cell--focused')).toBe(true)

    fireEvent.click(getByTestId('pod-focus-4box'))
    expect(queryByTestId('pod-seat-switcher')).toBeNull()
    unmount()
    setLanguage('es')
  })

  it('keeps per-seat controls focused on phase stops + seat focus and restores collapsed HandBar via compact pill even when focused on another seat', () => {
    setLanguage('en')
    const game = makeGameView({
      activePlayerId: 'p-alice',
      myPlayerId: 'p-alice',
      myHand: {
        'h-1': makeCard({ id: 'h-1', name: 'Sol Ring', parentId: 'h-1' }),
        'h-2': makeCard({ id: 'h-2', name: 'Arcane Signet', parentId: 'h-2' }),
      },
      players: [
        makePlayer({ playerId: 'p-alice', name: 'Alice', controlled: true, isActive: true, commandList: [] }),
        makePlayer({ playerId: 'p-bob', name: 'Bob', commandList: [] }),
        makePlayer({ playerId: 'p-carol', name: 'Carol', commandList: [] }),
        makePlayer({ playerId: 'p-dave', name: 'Dave', commandList: [] }),
      ],
    })

    const { container, getByTestId, queryByTestId, unmount } = render(<PodBoard game={game} />)

    const aliceControls = getByTestId('seat-controls-p-alice')
    const aliceFocusBtn = getByTestId('seat-focus-p-alice')
    expect(aliceControls.closest('.pz-bottom-row')).not.toBeNull()
    expect(aliceFocusBtn.nextElementSibling).toBeNull()
    expect(queryByTestId('hand-visibility-toggle')).toBeNull()
    expect(getByTestId('hand-bar')).not.toBeNull()
    expect(queryByTestId('hand-restore-pill')).toBeNull()

    // Collapse HandBar out of the board layout
    act(() => {
      setHandHidden(true)
    })
    expect(queryByTestId('hand-bar')).toBeNull()
    expect(container.querySelector('.pod-board')?.classList.contains('has-hand-collapsed')).toBe(true)
    const pill = getByTestId('hand-restore-pill')
    expect(pill.textContent).toContain('Show hand (2)')

    // Focus another seat while hand is hidden: restore pill stays available and pops hand back up
    fireEvent.click(getByTestId('seat-focus-p-bob'))
    expect(queryByTestId('hand-bar')).toBeNull()
    fireEvent.click(getByTestId('hand-restore-pill'))
    expect(getByTestId('hand-bar')).not.toBeNull()
    expect(queryByTestId('hand-restore-pill')).toBeNull()
    expect(container.querySelector('.pod-board')?.classList.contains('has-hand-collapsed')).toBe(false)

    unmount()
    setLanguage('es')
  })
})
