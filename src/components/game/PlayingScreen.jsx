import BattleArena from './BattleArena'
import ActionPanel from './ActionPanel'

function PlayingScreen({ state, actions }) {
  const {
    myPlayerId,
    currentTurnPlayerId,
    playerStates = [],
    myScore = 0,
    scores = {},
  } = state

  const isMyTurn = currentTurnPlayerId === myPlayerId
  const currentParent = playerStates.find((p) => p.playerId === currentTurnPlayerId)
  const parentName = currentParent?.playerName || '相手'

  const hasAnyScore = Object.values(scores).some((s) => s > 0)
  const myState = playerStates.find((p) => p.playerId === myPlayerId)
  const myName = myState?.playerName || '自分'
  const opponents = playerStates.filter((p) => p.playerId !== myPlayerId)

  return (
    <div className={`screen playing-screen ${isMyTurn ? 'border-player' : 'border-enemy'}`}>
      <div className="status-header">
        <div className={`turn-indicator ${isMyTurn ? 'active-player' : 'active-enemy'}`}>
          <span>{isMyTurn ? '★ 自分のターン ★' : `☆ ${parentName} のターン ☆`}</span>
        </div>
      </div>

      {hasAnyScore && (
        <div className="series-score-badge fade-in">
          {opponents.length === 1 ? (
            <span>
              通算成績: {myName} <b>{myScore}</b>勝 - <b>{scores[opponents[0].playerId] || 0}</b>勝 {opponents[0].playerName || '相手'}
            </span>
          ) : (
            <span>
              通算勝数: {playerStates.map((p) => `${p.playerName || 'プレイヤー'} ${scores[p.playerId] || 0}勝`).join(' / ')}
            </span>
          )}
        </div>
      )}

      <BattleArena state={state} />

      <ActionPanel state={state} actions={actions} />
    </div>
  )
}

export default PlayingScreen
