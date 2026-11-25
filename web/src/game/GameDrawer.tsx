import { useState } from 'react'
import type { ReactNode } from 'react'
import { useGame, useSettings } from '../state/store'
import { useTranslation } from '../i18n'
import IconButton from '../ui/IconButton'
import CloseButton from '../ui/CloseButton'
import type { IconName } from '../ui/Icon'
import ActionFeed from './ActionFeed'
import DeckTrackerPanel from './DeckTrackerPanel'
import MechanicsTray from './MechanicsTray'
import MechanicsOverview from './MechanicsOverview'
import CommanderDamageMatrix from './CommanderDamageMatrix'
import CommanderSeatMatrix from './CommanderSeatMatrix'
import { DrawerHeadSlotContext } from './drawerHeadSlot'
import './GameDrawer.css'

export type DrawerTab = 'stack' | 'log' | 'tracker' | 'commander' | 'mechanics'

interface DrawerTabDef {
  id: DrawerTab
  icon: IconName
  label: string
  title: string
  badge?: ReactNode
  hidden?: boolean
}

export function useDrawerTabs(_active: DrawerTab | null, stackCount: number, hasCommanders: boolean, hasActiveMechanics: boolean, mechanicsCount?: number): DrawerTabDef[] {
  const { t } = useTranslation()
  return [
    {
      id: 'stack',
      icon: 'wand',
      label: t('game', 'tab_stack'),
      title: t('game', 'tab_stack'),
      badge: stackCount > 0 && <span className="right-tab-badge active-stack" data-testid="stack-count">{stackCount}</span>,
    },
    { id: 'log', icon: 'history', label: t('game', 'tab_log'), title: t('game', 'tab_log') },
    { id: 'tracker', icon: 'layers', label: t('game', 'tab_tracker'), title: t('game', 'tab_tracker') },
    { id: 'commander', icon: 'crown', label: t('game', 'tab_commander'), title: t('game', 'commander_damage'), hidden: !hasCommanders },
    {
      id: 'mechanics',
      icon: 'sparkles',
      label: t('game', 'tab_mechanics'),
      title: t('game', 'tab_mechanics'),
      badge: hasActiveMechanics && (
        <span className="right-tab-badge active-mechanics" data-testid="mechanics-count">{mechanicsCount ?? '★'}</span>
      ),
    },
  ]
}

interface DrawerTogglesProps {
  active: DrawerTab | null
  stackCount: number
  onToggle: (tab: DrawerTab) => void
  hasCommanders: boolean
  hasActiveMechanics: boolean
  exclude?: readonly DrawerTab[]
  mechanicsCount?: number
}

export function DrawerToggles({ active, stackCount, onToggle, hasCommanders, hasActiveMechanics, exclude = [], mechanicsCount }: DrawerTogglesProps) {
  const tabs = useDrawerTabs(active, stackCount, hasCommanders, hasActiveMechanics, mechanicsCount).filter((tab) => !exclude.includes(tab.id))
  return (
    <div className="drawer-toggles" role="toolbar">
      {tabs.filter((tab) => !tab.hidden).map((tab) => (
        <IconButton
          key={tab.id}
          icon={tab.icon}
          label={tab.title}
          variant="ghost"
          size="sm"
          className={`right-tab-btn drawer-toggle${active === tab.id ? ' is-active' : ''}`}
          aria-pressed={active === tab.id}
          data-testid={`drawer-tab-${tab.id}`}
          onClick={() => onToggle(tab.id)}
        >
          {tab.badge}
        </IconButton>
      ))}
    </div>
  )
}

export function DrawerBody({ tab, stack = null }: { tab: DrawerTab; stack?: ReactNode }) {
  const game = useGame()
  const v2 = useSettings().gameUi === 'v2'
  return (
    <>
      {tab === 'stack' ? (
        stack
      ) : tab === 'log' ? (
        <ActionFeed />
      ) : tab === 'tracker' ? (
        <DeckTrackerPanel />
      ) : tab === 'commander' ? (
        <div className="sidebar-commander-tab">
          {v2 ? <CommanderSeatMatrix game={game} /> : <CommanderDamageMatrix game={game} defaultView="cards" />}
        </div>
      ) : v2 ? (
        <MechanicsOverview />
      ) : (
        <MechanicsTray />
      )}
    </>
  )
}

export default function GameDrawer({ tab, stackCount, stack, onClose }: { tab: DrawerTab; stackCount: number; stack: ReactNode; onClose: () => void }) {
  const { t } = useTranslation()
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null)
  const titles: Record<DrawerTab, string> = {
    stack: `${t('game', 'stack')} (${stackCount})`,
    log: t('game', 'tab_log'),
    tracker: t('game', 'tab_tracker'),
    commander: t('game', 'commander_damage'),
    mechanics: t('game', 'tab_mechanics'),
  }
  return (
    <aside className="game-drawer" data-testid="game-drawer" data-tab={tab}>
      <header className="game-drawer-head">
        <span className="game-drawer-title">{titles[tab]}</span>
        <div className="game-drawer-head-actions" ref={setHeadSlot} data-testid="game-drawer-head-actions" />
        <CloseButton variant="plain" size="sm" onClick={onClose} />
      </header>
      <DrawerHeadSlotContext.Provider value={headSlot}>
      <div className="game-drawer-content">
        <DrawerBody tab={tab} stack={stack} />
      </div>
      </DrawerHeadSlotContext.Provider>
    </aside>
  )
}
