import CloseButton from '../ui/CloseButton'
import Chip from '../ui/Chip'
import type { UsersView, TableView } from '../net/types'
import Icon from '../ui/Icon'
import RankBadge from './RankBadge'
import CountryFlag from './CountryFlag'
import AvatarImage from './AvatarImage'
import PingBadge from './PingBadge'
import { isUserInGame } from './lobbyUtils'
import { useTranslation } from '../i18n'
import './UserActionModal.css'

interface UserActionModalProps {
  user: UsersView
  currentUsername: string
  tables?: TableView[]
  onViewLeaderboard: (username: string) => void
  onWatchTable?: (tableId: string) => void
  onClose: () => void
}

export default function UserActionModal({
  user,
  currentUsername,
  tables = [],
  onViewLeaderboard,
  onWatchTable,
  onClose,
}: UserActionModalProps) {
  const { t } = useTranslation()
  const isMe = user.userName.toLowerCase() === currentUsername.toLowerCase()

  // Find table where player is currently playing, if any
  const currentTable = tables.find((t) =>
    (t.seats ?? []).some((s) => s.playerName?.toLowerCase() === user.userName.toLowerCase())
  )

  const handleWatchGame = () => {
    if (currentTable && onWatchTable) {
      onWatchTable(currentTable.tableId)
      onClose()
    }
  }

  return (
    <div
      className="overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="dialog panel user-action-dialog">
        <div className="user-action-header">
          <div className="user-action-avatar-col">
            <AvatarImage avatarId={user.avatarId} username={user.userName} size="large" />
          </div>

          <div className="user-action-identity-col">
            <div className="user-action-title-row">
              <CountryFlag flagName={user.flagName} />
              <h3 className="user-action-name">{user.userName}</h3>
              {isMe && <span className="me-badge">{t('game', 'you')}</span>}
            </div>

            <div className="user-action-badges-row">
              <RankBadge elo={user.constructedRating} compact showElo />
              {user.matchHistory && (
                <Chip size="xs" icon="trophy">{user.matchHistory}</Chip>
              )}
              {user.infoPing && <PingBadge infoPing={user.infoPing} compact />}
            </div>

            <div className="user-action-status-row">
              {isUserInGame(user.infoGames) ? (
                <span className="user-status-playing"><Icon name="swords" size={12} /> {user.infoGames}</span>
              ) : (
                <span className="user-status-idle"><Icon name="userCheck" size={12} /> {t('lobby', 'user_status_available')}</span>
              )}
            </div>
          </div>

          <CloseButton variant="solid" size="lg" className="user-action-close-btn" onClick={onClose} />
        </div>

        {/* Action Buttons Grid */}
        <div className="user-action-body">
          {currentTable && currentTable.spectatorsAllowed && onWatchTable && (
            <button type="button" className="user-action-btn spectate-btn" onClick={handleWatchGame}>
              <span className="action-btn-icon"><Icon name="eye" size={16} /></span>
              <div className="action-btn-text">
                <span className="action-btn-title">{t('lobby', 'useraction_spectate')}</span>
                <span className="action-btn-desc">{t('lobby', 'useraction_spectate_hint', { tableName: currentTable.tableName })}</span>
              </div>
            </button>
          )}

          <button
            type="button"
            className="user-action-btn"
            onClick={() => {
              onViewLeaderboard(user.userName)
              onClose()
            }}
          >
            <span className="action-btn-icon"><Icon name="trophy" size={16} /></span>
            <div className="action-btn-text">
              <span className="action-btn-title">{t('lobby', 'useraction_profile_title')}</span>
              <span className="action-btn-desc">{t('lobby', 'useraction_profile_desc')}</span>
            </div>
          </button>

        </div>
      </div>
    </div>
  )
}
