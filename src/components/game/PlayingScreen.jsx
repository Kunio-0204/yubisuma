import BattleArena from './BattleArena'
import ActionPanel from './ActionPanel'

function PlayingScreen({ state, actions }) {
  const { turn, myScore, enemyScore } = state

  return (
    <div className={`screen playing-screen ${turn === 'player' ? 'border-player' : 'border-enemy'}`}>
      <div className="status-header">
        <div className={`turn-indicator ${turn === 'player' ? 'active-player' : 'active-enemy'}`}>
          <span>{turn === 'player' ? '★ 自分のターン ★' : '☆ 相手のターン ☆'}</span>
        </div>
      </div>

      {(myScore > 0 || enemyScore > 0) && (
        <div className="series-score-badge fade-in">
          <span>通算成績: 自分 <b>{myScore}</b>勝 - <b>{enemyScore}</b>勝 相手</span>
        </div>
      )}

      <BattleArena state={state} />

      <ActionPanel state={state} actions={actions} />
    </div>
  )
}

export default PlayingScreen
