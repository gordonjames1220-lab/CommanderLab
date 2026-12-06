// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MyMatchStats from './MyMatchStats'
import { matchHistoryStore } from '../system/matchHistory'
import * as cmds from '../net/commands'
import { setState } from '../state/state'

const record = (n: number, over: Record<string, unknown> = {}) => ({
  endedAt: 1000 + n,
  gameId: `game${n}xxxx`,
  deckName: 'Burn',
  format: 'Constructed - Modern',
  opponents: ['Bob'],
  result: 'win' as const,
  turns: 5,
  life: 10,
  ...over,
})

describe('MyMatchStats', () => {
  beforeEach(async () => {
    setState({ wsAlive: false })
    await matchHistoryStore.clear()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    cleanup()
  })

  it('shows an empty state without recorded games', async () => {
    render(<MyMatchStats />)
    await waitFor(() => expect(screen.getByText(/Aún no hay partidas/)).not.toBeNull())
  })

  it('shows totals and switches the grouping', async () => {
    await matchHistoryStore.add(record(1))
    await matchHistoryStore.add(record(2, { result: 'loss', deckName: 'Elves', opponents: ['Cy'] }))
    await matchHistoryStore.add(record(3))
    render(<MyMatchStats />)
    await waitFor(() => expect(screen.getByText(/Victorias: 2/)).not.toBeNull())
    expect(screen.getByText(/Derrotas: 1/)).not.toBeNull()
    expect(screen.getAllByText(/67%/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Burn').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('tab', { name: 'Por rival' }))
    expect(screen.getAllByText('Cy').length).toBeGreaterThan(0)
  })

  it('renders friend group standings when connected leaderboard returns profiles', async () => {
    setState({ wsAlive: true })
    vi.spyOn(cmds, 'profileLeaderboard').mockResolvedValue([
      { username: 'alice', displayName: 'Alice', flagName: 'us', avatarId: 4, games: 5, wins: 4, losses: 1, winRate: 0.8, deckCount: 3 },
      { username: 'bob', displayName: 'Bob', flagName: 'ca', avatarId: 7, games: 5, wins: 2, losses: 3, winRate: 0.4, deckCount: 2 },
    ])
    const { getByTestId } = render(<MyMatchStats />)
    await waitFor(() => expect(getByTestId('group-leaderboard')).not.toBeNull())
    expect(screen.getByText('Alice')).not.toBeNull()
    expect(screen.getByText('4-1')).not.toBeNull()
    expect(screen.getByText('Bob')).not.toBeNull()
  })
})
