import { useNavigate } from 'react-router-dom'
import { RotateCcw, Home, Sparkles, UserX } from 'lucide-react'
import { socket } from '../../lib/socket'

function ResultScreen({ state, onRestart }) {
  const navigate = useNavigate()
  const {
    winner,
    playerHandsCount,
    enemyHandsCount,
    rematchRequested,
    opponentRematchRequested,
    opponentLeft,
    myScore,
    enemyScore,
  } = state

  const handleHomeClick = () => {
    socket.emit('leave_room')
    navigate('/home')
  }

  return (
    <div className="screen clear-screen">
      <h1 className={`clear-title ${winner === 'player' ? 'text-win' : 'text-lose'}`}>
        {winner === 'player' ? 'YOU WIN!! 🎉' : 'GAME OVER 👾'}
      </h1>
      <p className="clear-message">
        {winner === 'player'
          ? 'お見事！ 相手の手をすべて減らし、完璧な勝利を収めました！'
          : '残念！ 相手に先を越されてしまいました。もう一度挑戦しましょう！'}
      </p>

      {opponentLeft ? (
        <div className="opponent-left-badge fade-in">
          <UserX size={18} color="#ef4444" />
          <span>相手が部屋を退出しました。</span>
        </div>
      ) : (
        opponentRematchRequested &&
        !rematchRequested && (
          <div className="rematch-notice-badge fade-in">
            <Sparkles size={16} color="#f5a623" />
            <span>相手が再戦を希望しています！</span>
          </div>
        )
      )}

      {(myScore > 0 || enemyScore > 0) && (
        <div className="result-series-score">
          <span>対戦成績: 自分 <b>{myScore}</b>勝 - <b>{enemyScore}</b>勝 相手</span>
        </div>
      )}

      <div className="final-hands-show">
        <p>最終残り本数</p>
        <p>自分: {playerHandsCount} 本 | 相手: {enemyHandsCount} 本</p>
      </div>

      <div className="result-actions">
        {!opponentLeft && (
          <button
            className="btn btn-restart"
            onClick={onRestart}
            disabled={rematchRequested}
          >
            <RotateCcw size={18} className="btn-icon" />
            {rematchRequested
              ? '相手の同意を待っています...'
              : opponentRematchRequested
              ? '再戦を受諾する'
              : 'もう一度遊ぶ'}
          </button>
        )}
        <button className="btn btn-home" onClick={handleHomeClick}>
          <Home size={18} className="btn-icon" />
          ホームに戻る
        </button>
      </div>
    </div>
  )
}

export default ResultScreen
