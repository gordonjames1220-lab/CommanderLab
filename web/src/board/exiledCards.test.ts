import { describe, expect, it } from 'vitest'
import { associatedExiledCardNames } from './exiledCards'
import { makeCard, makeGameView, makePermanent, makePlayer } from '../__fixtures__/gameViews'

describe('associatedExiledCardNames', () => {
  it('extracts exiled cards from a GameView.exiles zone matched by permanent id', () => {
    const oRing = makePermanent({ id: 'oring-1', name: 'Oblivion Ring' })
    const game = makeGameView({
      players: [makePlayer({ playerId: 'p1', name: 'Alice', battlefield: { 'oring-1': oRing } })],
      exiles: [
        {
          id: 'oring-1',
          name: 'Oblivion Ring - Exile',
          cards: {
            'ex-1': makeCard({ id: 'ex-1', name: 'Primeval Titan' }),
          },
        },
      ],
    })

    expect(associatedExiledCardNames(oRing, { game })).toEqual(['Primeval Titan'])
  })

  it('disambiguates multiple identically named permanents using the XMage [shortId] tag', () => {
    const scepterA = makePermanent({ id: 'abc11111-0000-0000-0000-000000000001', name: 'Isochron Scepter' })
    const scepterB = makePermanent({ id: 'def22222-0000-0000-0000-000000000002', name: 'Isochron Scepter' })
    const game = makeGameView({
      players: [
        makePlayer({
          playerId: 'p1',
          name: 'Alice',
          battlefield: {
            [scepterA.id!]: scepterA,
            [scepterB.id!]: scepterB,
          },
        }),
      ],
      exiles: [
        {
          id: 'hashed-zone-a',
          name: 'Isochron Scepter [abc] - Exile',
          cards: { 'ex-a': makeCard({ id: 'ex-a', name: 'Counterspell' }) },
        },
        {
          id: 'hashed-zone-b',
          name: 'Isochron Scepter [def]',
          cards: { 'ex-b': makeCard({ id: 'ex-b', name: 'Lightning Bolt' }) },
        },
      ],
    })

    expect(associatedExiledCardNames(scepterA, { game })).toEqual(['Counterspell'])
    expect(associatedExiledCardNames(scepterB, { game })).toEqual(['Lightning Bolt'])
  })

  it('ignores shared global and player-scoped exile zones', () => {
    const permanent = makePermanent({ id: 'p-1', name: 'Permanent' })
    const bear = makePermanent({ id: 'p-2', name: 'Runeclaw Bear' })
    const game = makeGameView({
      players: [
        makePlayer({
          playerId: 'p1',
          name: 'Alice',
          battlefield: { 'p-1': permanent, 'p-2': bear },
        }),
      ],
      exiles: [
        {
          id: '1192eb9d-9818-42d8-a060-46305a617708',
          name: 'Permanent - Exile',
          cards: { 'ex-1': makeCard({ id: 'ex-1', name: 'Swords to Plowshares' }) },
        },
        {
          id: 'plot-1',
          name: 'Plots of Alice - Exile',
          cards: { 'ex-2': makeCard({ id: 'ex-2', name: 'Rictus Robber' }) },
        },
      ],
    })

    expect(associatedExiledCardNames(permanent, { game })).toEqual([])
    expect(associatedExiledCardNames(bear, { game })).toEqual([])
  })

  it('preserves multiple distinct exiled cards sharing a name within one ExileView', () => {
    const sphere = makePermanent({ id: 'de710000-0000-0000-0000-000000000001', name: 'Detention Sphere' })
    const game = makeGameView({
      players: [makePlayer({ playerId: 'p1', name: 'Alice', battlefield: { [sphere.id!]: sphere } })],
      exiles: [
        {
          id: 'hashed-det',
          name: 'Exiled with Detention Sphere [de7]',
          cards: {
            'g-1': makeCard({ id: 'g-1', name: 'Goblin Guide' }),
            'g-2': makeCard({ id: 'g-2', name: 'Goblin Guide' }),
          },
        },
      ],
    })

    expect(associatedExiledCardNames(sphere, { game })).toEqual(['Goblin Guide', 'Goblin Guide'])
  })

  it('extracts imprinted/exiled cards from live XMage rules info lines without triggering on static oracle text', () => {
    const mox = makePermanent({
      id: 'mox-1',
      name: 'Chrome Mox',
      rules: [
        'Imprint — When {this} enters, you may exile a nonartifact, nonland card from your hand.',
        "ICON_GOODImprinted: <font color='#B0C4DE'>Polukranos, World Eater</font> [e4f]",
      ],
    })
    expect(associatedExiledCardNames(mox)).toEqual(['Polukranos, World Eater'])

    const multiple = makePermanent({
      id: 'vat-1',
      name: 'Soul Cauldron',
      rules: ["Exiled cards: Walking Ballista [1a2], Grist, the Hunger Tide [3b4]"],
    })
    expect(associatedExiledCardNames(multiple)).toEqual(['Walking Ballista', 'Grist, the Hunger Tide'])

    const staticOnly = makePermanent({
      id: 'c-1',
      name: 'Void Maw',
      rules: ['Imprint — When Chrome Mox enters, you may exile a card.', 'Exiled cards return to play later.'],
    })
    expect(associatedExiledCardNames(staticOnly)).toEqual([])
  })

  it('deduplicates a card listed in both GameView.exiles and rules while keeping distinct off-battlefield cards clear', () => {
    const scepterBattlefield = makePermanent({
      id: 'scep-1',
      name: 'Isochron Scepter',
      rules: ['Imprinted card: Silence [9a9]'],
    })
    const scepterHand = makeCard({
      id: 'scep-hand',
      name: 'Isochron Scepter',
      rules: ['Imprint — When Isochron Scepter enters, exile an instant card.'],
    })
    const game = makeGameView({
      players: [makePlayer({ playerId: 'p1', name: 'Alice', battlefield: { 'scep-1': scepterBattlefield } })],
      myHand: { 'scep-hand': scepterHand },
      exiles: [
        {
          id: 'z-1',
          name: 'Isochron Scepter - Exile',
          cards: { 's-1': makeCard({ id: 's-1', name: 'Silence' }) },
        },
      ],
    })

    expect(associatedExiledCardNames(scepterBattlefield, { game })).toEqual(['Silence'])
    expect(associatedExiledCardNames(scepterHand, { game })).toEqual([])
  })

  it('uses the faceDownLabel fallback for hidden face-down exiled cards', () => {
    const hideaway = makePermanent({ id: 'hw-1', name: 'Mosswort Bridge' })
    const game = makeGameView({
      players: [makePlayer({ playerId: 'p1', name: 'Alice', battlefield: { 'hw-1': hideaway } })],
      exiles: [
        {
          id: 'hw-1',
          name: 'Mosswort Bridge - Exile',
          cards: { 'fd-1': makeCard({ id: 'fd-1', name: '', faceDown: true, hideInfo: true }) },
        },
      ],
    })

    expect(associatedExiledCardNames(hideaway, { game, faceDownLabel: 'Face-down card' })).toEqual(['Face-down card'])
  })

  it('extracts XMage bracketed hyphen imprint hints and opponent battlefield Isochron Scepter links without matching Imprint oracle text', () => {
    const oppScepter = makePermanent({
      id: 'a1b20000-0000-0000-0000-000000000001',
      controllerId: 'opp-1',
      name: 'Isochron Scepter',
      rules: [
        'Imprint — When Isochron Scepter enters, you may exile an instant card with mana value 2 or less from your hand.',
        "<br/><hintstart/><font color='blue'>[Imprinted card - Counterspell [c9f]]</font>",
      ],
    })
    const myScepter = makePermanent({
      id: 'f0010000-0000-0000-0000-000000000002',
      controllerId: 'me-1',
      name: 'Isochron Scepter',
      rules: ['Imprint — When Isochron Scepter enters, you may exile an instant card with mana value 2 or less from your hand.'],
    })
    const game = makeGameView({
      myPlayerId: 'me-1',
      players: [
        makePlayer({ playerId: 'me-1', name: 'Me', controlled: true, battlefield: { [myScepter.id!]: myScepter } }),
        makePlayer({ playerId: 'opp-1', name: 'Opponent', controlled: false, battlefield: { [oppScepter.id!]: oppScepter } }),
      ],
      exiles: [
        {
          id: 'hashed-scepter',
          name: 'Exile - Isochron Scepter [a1b]',
          cards: { 'cs-1': makeCard({ id: 'cs-1', name: 'Counterspell' }) },
        },
      ],
    })

    expect(associatedExiledCardNames(oppScepter, { game })).toEqual(['Counterspell'])
    expect(associatedExiledCardNames(myScepter, { game })).toEqual([])
  })
})
