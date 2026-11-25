import { useTranslation } from '../i18n'
import Icon from '../ui/Icon'
import type { LobbyTab } from './lobbyUtils'

interface SidebarProps {
  activeTab: LobbyTab
  onTabChange: (tab: LobbyTab) => void
  tableCount: number
  onCreate: () => void
  onOpenRoomLeaderboard: () => void
}

export default function LobbySidebar({
  activeTab, onTabChange, tableCount, onCreate, onOpenRoomLeaderboard,
}: SidebarProps) {
  const { t } = useTranslation()
  return (
    <nav className="lobby-sidebar" aria-label={t('lobby', 'nav_aria_main')}>
      <button
        type="button"
        className="sidebar-btn hero-create-btn"
        onClick={onCreate}
        title={t('lobby.nav_new')}
      >
        <span className="sidebar-btn-icon"><Icon name="plus" size={16} /></span>
        <span className="sidebar-btn-label">{t('lobby.nav_new')}</span>
      </button>

      <div className="sidebar-divider" />

      <button
        type="button"
        className={`sidebar-btn ${activeTab === 'tables' ? 'active' : ''}`}
        onClick={() => onTabChange('tables')}
        title={`${t('lobby.nav_tables')} (${tableCount})`}
      >
        <span className="sidebar-btn-icon"><Icon name="swords" size={16} /></span>
        <span className="sidebar-btn-label">{t('lobby.nav_tables')}{tableCount > 0 ? ` (${tableCount})` : ''}</span>
      </button>

      <button
        type="button"
        className={`sidebar-btn ${activeTab === 'decks' ? 'active' : ''}`}
        onClick={() => onTabChange('decks')}
        title={t('lobby.nav_decks')}
      >
        <span className="sidebar-btn-icon"><Icon name="layers" size={16} /></span>
        <span className="sidebar-btn-label">{t('lobby.nav_decks')}</span>
      </button>

      <button
        type="button"
        className={`sidebar-btn ${activeTab === 'matches' ? 'active' : ''}`}
        onClick={() => onTabChange('matches')}
        title={t('lobby.nav_history')}
        data-testid="nav-matches"
      >
        <span className="sidebar-btn-icon"><Icon name="scrollText" size={16} /></span>
        <span className="sidebar-btn-label">{t('lobby.nav_history')}</span>
      </button>

      <button
        type="button"
        className="sidebar-btn sidebar-btn-leaderboard"
        onClick={onOpenRoomLeaderboard}
        title={t('lobby.nav_ranking')}
      >
        <span className="sidebar-btn-icon"><Icon name="trophy" size={16} /></span>
        <span className="sidebar-btn-label">{t('lobby.nav_ranking')}</span>
      </button>
    </nav>
  )
}

interface MobileNavProps {
  activeTab: LobbyTab
  onTabChange: (tab: LobbyTab) => void
}

export function LobbyMobileNav({
  activeTab, onTabChange,
}: MobileNavProps) {
  const { t } = useTranslation()
  return (
    <nav className="lobby-mobile-bottom-nav" aria-label={t('lobby', 'nav_aria_mobile')}>
      <button type="button" className={`mobile-nav-btn ${activeTab === 'tables' ? 'active' : ''}`} onClick={() => onTabChange('tables')}>
        <span className="mobile-nav-icon"><Icon name="swords" size={16} /></span><span>{t('lobby.nav_tables')}</span>
      </button>
      <button type="button" className={`mobile-nav-btn ${activeTab === 'decks' ? 'active' : ''}`} onClick={() => onTabChange('decks')}>
        <span className="mobile-nav-icon"><Icon name="layers" size={16} /></span><span>{t('lobby.nav_decks')}</span>
      </button>
      <button type="button" className={`mobile-nav-btn ${activeTab === 'matches' ? 'active' : ''}`} onClick={() => onTabChange('matches')}>
        <span className="mobile-nav-icon"><Icon name="scrollText" size={16} /></span><span>{t('lobby.nav_history')}</span>
      </button>
    </nav>
  )
}
