import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as cmds from '../net/commands'
import {
  activatePassUntilAffected,
  cancelPassUntilAffected,
  getState,
  handleMessage,
  markLocalPriorityAction,
  maybeAutoPass,
  reset,
  setSetting,
  setState,
} from '../state/store'
import { makeCard, makeGameView, makePermanent, makePlayer } from '../__fixtures__/gameViews'
import { initSeatPhaseStops, toggleSeatStopInMap } from './seatPhaseStops'
import { CANCEL_SKIP_ACTION } from './skips'

function oppTurnGame(overrides: Record<string, unknown> = {}) {
  const me = makePlayer({
    playerId: 'p1',
    name: 'Alice',
    controlled: true,
    isActive: false,
    hasPriority: true,
    ...(overrides.meFlags as Record<string, unknown> | undefined),
  })
  const opp = makePlayer({
    playerId: 'p2',
    name: 'Bob',
    isActive: true,
    hasPriority: false,
  })
  const extraPlayers = (overrides.extraPlayers as ReturnType<typeof makePlayer>[] | undefined) ?? []
  return makeGameView({
    myPlayerId: 'p1',
    turn: 4,
    phase: 'PRECOMBAT_MAIN',
    step: 'PRECOMBAT_MAIN',
    activePlayerId: 'p2',
    activePlayerName: 'Bob',
    players: [me, opp, ...extraPlayers],
    ...(overrides.gameFields as Record<string, unknown> | undefined),
  })
}

function selectWindow(game: ReturnType<typeof makeGameView>) {
  setState({ game, priorityRequest: game })
  maybeAutoPass(game)
}

describe('Pass Until Affected', () => {
  beforeEach(() => {
    reset()
    vi.restoreAllMocks()
    setState({ gameId: 'g-affected', phase: 'game' })
    setSetting('smartStops', false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    reset()
  })

  it('auto-passes routine opponent windows even with instants in hand or smartStops off', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    const game = oppTurnGame({
      gameFields: {
        canPlayObjects: {
          objects: {
            'instant-1': { basicCastAbilities: [{ id: 'cast-1', value: 'Cast Counterspell' }] },
          },
        },
      },
    })
    setState({ game, priorityRequest: game })

    activatePassUntilAffected('g-affected')
    expect(getState().passUntilAffected).toBe(true)
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(passSpy).toHaveBeenCalledWith(false, 'g-affected')

    const nextEmpty = oppTurnGame({ gameFields: { step: 'BEGIN_COMBAT', phase: 'COMBAT' } })
    selectWindow(nextEmpty)
    expect(passSpy).toHaveBeenCalledTimes(2)
    expect(getState().passUntilAffected).toBe(true)
  })

  it('keeps passing routine opponent spells, self-buffs, mana abilities, and spells targeting other opponents', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    const carol = makePlayer({
      playerId: 'p3',
      name: 'Carol',
      battlefield: {
        'opp3-crit': makePermanent({ id: 'opp3-crit', controllerId: 'p3', name: 'Runeclaw Bear' }),
      },
    })

    const routineCards = [
      makeCard({ id: 's-1', name: 'Grizzly Bears', controllerId: 'p2', cardTypes: ['CREATURE'], rules: [] }),
      makeCard({ id: 's-2', name: 'Opt', controllerId: 'p2', cardTypes: ['INSTANT'], rules: ['Scry 1. <i>(Look at the top card of your library.)</i> <br>Draw a card.'] }),
      makeCard({ id: 's-3', name: 'Cultivate', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.'] }),
      makeCard({ id: 's-4', name: 'Lightning Bolt', controllerId: 'p2', cardTypes: ['INSTANT'], targets: ['p3'], rules: ['{this} deals 3 damage to any target.'] }),
      makeCard({ id: 's-5', name: 'Path to Exile', controllerId: 'p2', cardTypes: ['INSTANT'], targets: ['opp3-crit'], rules: ['Exile target creature. Its controller may search their library for a basic land card.'] }),
      makeCard({ id: 's-6', name: 'Cyclonic Rift', controllerId: 'p2', cardTypes: ['INSTANT'], targets: ['opp3-crit'], rules: ['Return target nonland permanent you don\'t control to its owner\'s hand.', 'Overload {6}{U} <i>(You may cast this spell for its overload cost.)</i>'] }),
      makeCard({ id: 's-7', name: 'Heroic Intervention', controllerId: 'p2', cardTypes: ['INSTANT'], rules: ['Permanents you control gain hexproof and indestructible until end of turn.'] }),
      makeCard({ id: 's-8', name: 'Crypt Ghast', controllerId: 'p2', cardTypes: ['CREATURE'], rules: ['Extort <i>(Whenever you cast a spell, you may pay {W/B}. If you do, each opponent loses 1 life and you gain that much life.)</i>', 'Whenever you tap a Swamp for mana, add an additional {B}.'] }),
      makeCard({ id: 's-9', name: 'Ability', controllerId: 'p2', abilityType: 'TRIGGERED_NONMANA', mageObjectType: 'ABILITY_STACK_FROM_CARD', rules: ['When Solemn Simulacrum enters, you may search your library for a basic land card.'] }),
      makeCard({ id: 's-10', name: 'Ability', controllerId: 'p2', abilityType: 'ACTIVATED_NONMANA', mageObjectType: 'ABILITY_STACK_FROM_CARD', targets: ['opp3-crit'], rules: ['Target creature an opponent controls can\'t block this turn.'] }),
      makeCard({ id: 's-11', name: '{T}: Add {G}', isAbility: true, abilityType: 'MANA', controllerId: 'p2' }),
    ]

    setState({ passUntilAffected: true })
    routineCards.forEach((card, idx) => {
      const game = oppTurnGame({
        extraPlayers: [carol],
        gameFields: {
          stack: { [card.id ?? `s-${idx}`]: card },
        },
      })
      selectWindow(game)
      expect(getState().passUntilAffected).toBe(true)
    })
    expect(passSpy).toHaveBeenCalledTimes(routineCards.length)
  })

  it('breaks when (1) a spell or ability targets the local player or any permanent/zone they control or own', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    const myCrit = makePermanent({ id: 'my-crit', controllerId: 'p1', name: 'Elvish Mystic' })
    const stolenOwnedCrit = makePermanent({ id: 'my-stolen', controllerId: 'p2', nameOwner: 'Alice', controlledByOwner: false, name: 'Llanowar Elves' })
    const myGyCard = makeCard({ id: 'my-gy-1', name: 'Snapcaster Mage' })
    const myExileCard = makeCard({ id: 'my-ex-1', name: 'Squee, the Immortal' })
    const myCmdCard = makeCard({ id: 'my-cmd-1', name: 'Atraxa, Praetors\' Voice' })
    const myStackSpell = makeCard({ id: 'my-spell-1', controllerId: 'p1', controllerName: 'Alice', name: 'Lightning Bolt', cardTypes: ['INSTANT'] })

    const baseOverrides = {
      meFlags: {
        battlefield: { 'my-crit': myCrit },
        graveyard: { 'my-gy-1': myGyCard },
        exile: { 'my-ex-1': myExileCard },
        commandList: [myCmdCard],
      },
      extraPlayers: [
        makePlayer({
          playerId: 'p3',
          name: 'Carol',
          battlefield: { 'my-stolen': stolenOwnedCrit },
        }),
      ],
    }

    const targetingCases = [
      makeCard({ id: 't-player', name: 'Lightning Bolt', controllerId: 'p2', targets: ['p1'], rules: ['{this} deals 3 damage to any target.'] }),
      makeCard({ id: 't-perm', name: 'Path to Exile', controllerId: 'p2', targets: ['my-crit'], rules: ['Exile target creature.'] }),
      makeCard({ id: 't-owned', name: 'Unsummon', controllerId: 'p2', targets: ['my-stolen'], rules: ['Return target creature to its owner\'s hand.'] }),
      makeCard({ id: 't-gy', name: 'Ability', controllerId: 'p2', abilityType: 'ACTIVATED_NONMANA', mageObjectType: 'ABILITY_STACK_FROM_CARD', targets: ['my-gy-1'], rules: ['Exile target card from a graveyard.'] }),
      makeCard({ id: 't-exile', name: 'Pull from Eternity', controllerId: 'p2', targets: ['my-ex-1'], rules: ['Put target face-up exiled card into its owner\'s graveyard.'] }),
      makeCard({ id: 't-cmd', name: 'Ability', controllerId: 'p2', targets: ['my-cmd-1'], rules: ['Put target commander into its owner\'s hand.'] }),
      makeCard({ id: 't-stack', name: 'Counterspell', controllerId: 'p2', targets: ['my-spell-1'], rules: ['Counter target spell.'] }),
      makeCard({
        id: 't-icon-fallback',
        name: 'Gitaxian Probe',
        controllerId: 'p2',
        targets: [],
        cardIcons: [{ cardIconType: 'OTHER_HAS_TARGETS', text: 'T-1', hint: 'Has 1 target(s):<br><br>Alice' }],
        rules: ['Look at target player\'s hand. Draw a card.'],
      }),
    ]

    for (const card of targetingCases) {
      setState({ passUntilAffected: true })
      const stack: Record<string, typeof card> = { [card.id!]: card }
      if (card.id === 't-stack') stack['my-spell-1'] = myStackSpell
      selectWindow(oppTurnGame({ ...baseOverrides, gameFields: { stack } }))
      expect(getState().passUntilAffected).toBe(false)
    }
    expect(passSpy).not.toHaveBeenCalled()
  })

  it('breaks when (2) a boardwipe or mass/global spell/ability affects permanents, creatures, lands, life, or boards', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })

    const massCases = [
      makeCard({ id: 'm-1', name: 'Wrath of God', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Destroy all creatures. They can\'t be regenerated.'] }),
      makeCard({ id: 'm-2', name: 'Wrath of God', controllerId: 'p2', isAbility: false }),
      makeCard({ id: 'm-3', name: 'Farewell', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Choose one or more —', '• Exile all artifacts.', '• Exile all creatures.'] }),
      makeCard({ id: 'm-4', name: 'Armageddon', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Destroy all lands.'] }),
      makeCard({ id: 'm-5', name: 'Blasphemous Act', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['{this} deals 13 damage to each creature.'] }),
      makeCard({ id: 'm-6', name: 'Toxic Deluge', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['All creatures get -X/-X until end of turn.'] }),
      makeCard({ id: 'm-7', name: 'Cyclonic Rift', controllerId: 'p2', cardTypes: ['INSTANT'], targets: null as unknown as string[], rules: ['Return target nonland permanent you don\'t control to its owner\'s hand.', 'Overload {6}{U} <i>(You may cast this spell for its overload cost.)</i>'] }),
      makeCard({ id: 'm-8', name: 'Wheel of Fortune', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Each player discards their hand, then draws seven cards.'] }),
      makeCard({ id: 'm-9', name: 'Ability', controllerId: 'p2', abilityType: 'TRIGGERED_NONMANA', mageObjectType: 'ABILITY_STACK_FROM_CARD', rules: ['When Rest in Peace enters, exile all graveyards.'] }),
      makeCard({ id: 'm-10', name: 'Repay in Kind', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Each player\'s life total becomes the lowest life total among all players.'] }),
    ]

    for (const card of massCases) {
      setState({ passUntilAffected: true })
      selectWindow(oppTurnGame({ gameFields: { stack: { [card.id!]: card } } }))
      expect(getState().passUntilAffected).toBe(false)
    }
    expect(passSpy).not.toHaveBeenCalled()
  })

  it('breaks when (3) combat declares attackers against local player, planeswalkers, or battles, or blockers can be declared', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    const pw = makePermanent({ id: 'pw-1', controllerId: 'p1', name: 'Jace, the Mind Sculptor', cardTypes: ['PLANESWALKER'] })
    const myBattle = makePermanent({ id: 'bat-1', controllerId: 'p1', name: 'Invasion of Zendikar', cardTypes: ['BATTLE'] })
    const protectedBattle = makePermanent({
      id: 'bat-2',
      controllerId: 'p2',
      name: 'Invasion of Gobakhan',
      cardTypes: ['BATTLE'],
      rules: ["Protected by <font color='#20B2AA'>Alice</font>"],
    })
    const opp3 = makePlayer({ playerId: 'p3', name: 'Carol' })
    const makePodView = (combatGroups: unknown[], step = 'DECLARE_ATTACKERS') => {
      const me = makePlayer({
        playerId: 'p1',
        name: 'Alice',
        controlled: true,
        isActive: false,
        hasPriority: true,
        battlefield: { 'pw-1': pw, 'bat-1': myBattle },
      })
      const opp2 = makePlayer({
        playerId: 'p2',
        name: 'Bob',
        isActive: true,
        hasPriority: false,
        battlefield: { 'bat-2': protectedBattle },
      })
      return makeGameView({
        myPlayerId: 'p1',
        turn: 5,
        phase: 'COMBAT',
        step,
        activePlayerId: 'p2',
        players: [me, opp2, opp3],
        combat: combatGroups as never,
      })
    }

    // Bob attacking Carol in 3-player pod (including DECLARE_BLOCKERS with no selectable blockers): keeps passing
    setState({ passUntilAffected: true, combat: { mode: 'block', selectable: [], special: false, chosen: [] } })
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['p3'], blockers: [] }], 'DECLARE_BLOCKERS'))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(true)

    // Bob attacking my planeswalker: stops and disarms
    setState({ combat: null })
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['pw-1'], blockers: [] }]))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)

    // Bob attacking battle I control: stops
    setState({ passUntilAffected: true })
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['bat-1'], blockers: [] }]))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)

    // Bob attacking battle I protect: stops
    setState({ passUntilAffected: true })
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['bat-2'], blockers: [] }]))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)

    // Bob attacking local player directly: stops
    setState({ passUntilAffected: true })
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['p1'], blockers: [] }]))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)

    // Declare blockers prompt with selectable blockers: stops
    setState({
      passUntilAffected: true,
      combat: { mode: 'block', selectable: ['blk-1'], special: false, chosen: [] },
    })
    selectWindow(makePodView([], 'DECLARE_BLOCKERS'))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)
  })

  it('breaks when (4) a spell/ability deals damage/life loss/poison to local player or alters/restricts their permanents/spells', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })

    const affectCases = [
      makeCard({ id: 'a-1', name: 'Exsanguinate', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Each opponent loses X life. You gain life equal to the life lost this way.'] }),
      makeCard({ id: 'a-2', name: 'Impact Tremors', controllerId: 'p2', abilityType: 'TRIGGERED_NONMANA', mageObjectType: 'ABILITY_STACK_FROM_CARD', rules: ['Whenever a creature you control enters, {this} deals 1 damage to each opponent.'] }),
      makeCard({ id: 'a-3', name: 'Vraska\'s Fall', controllerId: 'p2', cardTypes: ['INSTANT'], rules: ['Each opponent sacrifices a creature or planeswalker and gets a poison counter.'] }),
      makeCard({ id: 'a-4', name: 'Silence', controllerId: 'p2', cardTypes: ['INSTANT'], rules: ['Your opponents can\'t cast spells this turn.'] }),
      makeCard({ id: 'a-5', name: 'Rule of Law', controllerId: 'p2', cardTypes: ['ENCHANTMENT'], rules: ['Each player can\'t cast more than one spell each turn.'] }),
      makeCard({ id: 'a-6', name: 'Thalia, Guardian of Thraben', controllerId: 'p2', cardTypes: ['CREATURE'], rules: ['First strike', 'Noncreature spells cost {1} more to cast.'] }),
      makeCard({ id: 'a-7', name: 'Blood Moon', controllerId: 'p2', cardTypes: ['ENCHANTMENT'], rules: ['Nonbasic lands are Mountains.'] }),
      makeCard({ id: 'a-8', name: 'Winter Orb', controllerId: 'p2', cardTypes: ['ARTIFACT'], rules: ['Players can\'t untap more than one land during their untap steps.'] }),
      makeCard({ id: 'a-9', name: 'Blind Obedience', controllerId: 'p2', cardTypes: ['ENCHANTMENT'], rules: ['Artifacts and creatures your opponents control enter tapped.'] }),
      makeCard({ id: 'a-10', name: 'Elesh Norn, Grand Cenobite', controllerId: 'p2', cardTypes: ['CREATURE'], rules: ['Other creatures you control get +2/+2.', 'Creatures your opponents control get -2/-2.'] }),
      makeCard({ id: 'a-11', name: 'Collector Ouphe', controllerId: 'p2', cardTypes: ['CREATURE'], rules: ['Activated abilities of artifacts can\'t be activated.'] }),
      makeCard({ id: 'a-12', name: 'Rhystic Study', controllerId: 'p2', cardTypes: ['ENCHANTMENT'], rules: ['Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.'] }),
      makeCard({ id: 'a-13', name: 'Torpor Orb', controllerId: 'p2', cardTypes: ['ARTIFACT'], rules: ['Creatures entering don\'t cause abilities to trigger.'] }),
    ]

    for (const card of affectCases) {
      setState({ passUntilAffected: true })
      selectWindow(oppTurnGame({ gameFields: { stack: { [card.id!]: card } } }))
      expect(getState().passUntilAffected).toBe(false)
    }

    // Proliferate breaks only when local player or their permanents have counters
    setState({ passUntilAffected: true })
    const prolif = makeCard({ id: 'a-prolif', name: 'Tezzeret\'s Gambit', controllerId: 'p2', cardTypes: ['SORCERY'], rules: ['Draw two cards, then proliferate.'] })
    selectWindow(oppTurnGame({ gameFields: { stack: { 'a-prolif': prolif } } }))
    expect(getState().passUntilAffected).toBe(true)
    expect(passSpy).toHaveBeenCalledTimes(1)

    selectWindow(oppTurnGame({
      meFlags: { counters: [{ name: 'poison', count: 1 }] },
      gameFields: { stack: { 'a-prolif': prolif } },
    }))
    expect(getState().passUntilAffected).toBe(false)
    expect(passSpy).toHaveBeenCalledTimes(1)
  })

  it('breaks when (5) a choice/target/modal prompt opens, or (6) local turn or armed once/locked phase stop is reached', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })

    // Choice prompt waiting
    setState({
      passUntilAffected: true,
      feedback: {
        method: 'GAME_ASK',
        gameId: 'g-affected',
        title: 'Question',
        message: 'Pay {1}?',
        mode: 'boolean',
        options: [],
        min: 1,
        max: 1,
      },
    })
    selectWindow(oppTurnGame())
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Incoming modal/target prompt via handleMessage disarms Pass Until Affected immediately
    setState({ feedback: null, passUntilAffected: true })
    handleMessage({
      type: 'event',
      method: 'GAME_CHOOSE_MODE',
      objectId: 'g-affected',
      messageId: 10,
      data: { message: 'Choose one', options: { m1: 'Draw', m2: 'Discard' } },
    })
    expect(getState().feedback).not.toBeNull()
    expect(getState().passUntilAffected).toBe(false)

    // Armed once seat stop on opponent's UPKEEP
    const baseOpp = oppTurnGame()
    let seats = initSeatPhaseStops(baseOpp.players)
    seats = toggleSeatStopInMap(seats, baseOpp.players![1], 'upkeep') // Bob UP (once)
    setState({ feedback: null, seatPhaseStops: seats, passUntilAffected: true })
    selectWindow(oppTurnGame({ gameFields: { step: 'UPKEEP', phase: 'UPKEEP' } }))
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Armed locked seat stop on opponent's END_TURN
    seats = toggleSeatStopInMap(seats, baseOpp.players![1], 'endStep', undefined, true) // Bob ET (locked)
    setState({ feedback: null, seatPhaseStops: seats, passUntilAffected: true })
    selectWindow(oppTurnGame({ gameFields: { step: 'END_TURN', phase: 'END' } }))
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Local player's turn reached
    setState({ seatPhaseStops: {}, passUntilAffected: true })
    const myTurn = makeGameView({
      myPlayerId: 'p1',
      turn: 6,
      phase: 'PRECOMBAT_MAIN',
      step: 'PRECOMBAT_MAIN',
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: true, hasPriority: true }),
        makePlayer({ playerId: 'p2', name: 'Bob', isActive: false, hasPriority: false }),
      ],
    })
    selectWindow(myTurn)
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)
  })

  it('overrides F11 auto-pass only when an affecting spell/event occurs and cancels F11 on server', () => {
    const actionSpy = vi.spyOn(cmds, 'sendPlayerAction').mockResolvedValue({ type: 'result', action: 'sendPlayerAction', ok: true })
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    vi.spyOn(cmds, 'updatePreferences').mockResolvedValue({ type: 'result', action: 'updatePreferences', ok: true })

    // F11 was active on server when Pass Until Affected engages
    const withF11 = oppTurnGame({ meFlags: { passedUntilEndStepBeforeMyTurn: true } })
    setState({ game: withF11, priorityRequest: withF11 })
    activatePassUntilAffected('g-affected')
    expect(actionSpy).toHaveBeenCalledWith(CANCEL_SKIP_ACTION, 'g-affected')

    // Routine opponent Opt while server still carries passedUntilEndStepBeforeMyTurn=true passes without breaking
    actionSpy.mockClear()
    passSpy.mockClear()
    setState({ passUntilAffected: true })
    const routineWithF11 = oppTurnGame({
      meFlags: { passedUntilEndStepBeforeMyTurn: true },
      gameFields: {
        stack: {
          'opt-1': makeCard({ id: 'opt-1', name: 'Opt', controllerId: 'p2', rules: ['Scry 1. Draw a card.'] }),
        },
      },
    })
    handleMessage({
      type: 'event',
      method: 'GAME_SELECT',
      objectId: 'g-affected',
      messageId: 41,
      data: { gameView: routineWithF11, options: {} },
    })
    maybeAutoPass(getState().game!)
    expect(actionSpy).not.toHaveBeenCalled()
    expect(passSpy).toHaveBeenCalledWith(false, 'g-affected')
    expect(getState().passUntilAffected).toBe(true)

    // When Farewell hits stack while server still carries passedUntilEndStepBeforeMyTurn=true, override F11 & break
    actionSpy.mockClear()
    passSpy.mockClear()
    const stackWithF11 = oppTurnGame({
      meFlags: { passedUntilEndStepBeforeMyTurn: true },
      gameFields: {
        stack: {
          'wipe-1': makeCard({ id: 'wipe-1', name: 'Farewell', isAbility: false }),
        },
      },
    })
    handleMessage({
      type: 'event',
      method: 'GAME_SELECT',
      objectId: 'g-affected',
      messageId: 42,
      data: { gameView: stackWithF11, options: {} },
    })
    maybeAutoPass(getState().game!)

    expect(actionSpy).toHaveBeenCalledWith(CANCEL_SKIP_ACTION, 'g-affected')
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Cancel helper clears active state
    setState({ passUntilAffected: true })
    cancelPassUntilAffected('g-affected')
    expect(getState().passUntilAffected).toBe(false)
  })

  it('never auto-passes when the local player has taken an action and holds priority or a choice prompt is open', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    setSetting('smartStops', true)
    setState({ passUntilAffected: true })

    markLocalPriorityAction(true)
    const afterAct = oppTurnGame()
    selectWindow(afterAct)
    expect(passSpy).not.toHaveBeenCalled()

    // Even with Pass Until Affected off & smartStops on, held local action is never auto-passed
    setState({ passUntilAffected: false })
    selectWindow(oppTurnGame())
    expect(passSpy).not.toHaveBeenCalled()

    // Choice prompt waiting blocks smartStops too
    markLocalPriorityAction(false)
    setState({
      userRequest: { title: 'Choose mode', message: 'Pick one' } as never,
    })
    selectWindow(oppTurnGame())
    expect(passSpy).not.toHaveBeenCalled()
  })
})
