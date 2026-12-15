import { useNavigate } from 'react-router-dom'
import { RotateCcw, Home, Sparkles, UserX } from 'lucide-react'
import { socket } from '../../lib/socket'
import { clearCurrentRoomId } from '../../lib/player'

function ResultScreen({ state, onRestart }) {
  const navigate = useNavigate()
  const {
    myPlayerId,
    playerStates = [],
    rankings = [],
    rematchRequested = false,
    opponentRematchRequested = false,
    opponentLeft = false,
    myScore = 0,
    scores = {},
  } = state

  const handleHomeClick = () => {
    socket.emit('leave_room')
    clearCurrentRoomId()
    navigate('/home')
  }

  const myRankEntry = rankings.find((r) => r.playerId === myPlayerId)
  const isMyWin = myRankEntry ? myRankEntry.rank === 1 : state.winner === 'player'
  const isMySurrender = myRankEntry?.reason === 'surrendered'
  const hasOpponentSurrender = rankings.some((r) => r.playerId !== myPlayerId && r.reason === 'surrendered')

  const resolveDisplayName = (entry) => {
    if (entry.playerName) return entry.playerName
    const ps = playerStates.find((p) => p.playerId === entry.playerId)
    if (ps?.playerName) return ps.playerName
    return 'プレイヤー'
  }

  const resolveReasonLabel = (reason) => {
    if (reason === 'finished') return 'クリア'
    if (reason === 'surrendered') return '降参'
    return '脱落'
  }

  return (
    <div className="screen clear-screen">
      <h1 className={`clear-title ${isMyWin ? 'text-win' : 'text-lose'}`}>
        {isMyWin ? 'VICTORY! 🎉' : isMySurrender ? '降参しました' : `第 ${myRankEntry?.rank || rankings.length || 2} 位`}
      </h1>
      <p className="clear-message">
        {isMyWin
          ? hasOpponentSurrender
            ? '対戦相手が降参したため勝利しました！'
            : 'お見事！ 見事1位で生き残りました！'
          : isMySurrender
          ? '降参により試合を終了しました。'
          : 'お疲れ様でした！ 次のバトルでリベンジしよう！'}
      </p>

      {/* ランキング一覧表示 */}
      {rankings.length > 0 && (
        <div className="rankings-box fade-in">
          <h3><span>最終順位ランキング</span></h3>
          <ul className="rankings-list">
            {rankings.map((entry) => {
              const isMe = entry.playerId === myPlayerId
              const displayName = resolveDisplayName(entry)
              return (
                <li key={entry.playerId} className={`ranking-item ${isMe ? 'ranking-me' : ''}`}>
                  <div className="ranking-left">
                    <span className="rank-badge">
                      {entry.rank === 1 ? '👑 1位' : `${entry.rank}位`}
                    </span>
                    <span className="rank-player-id">
                      {isMe ? `${displayName} (あなた)` : displayName}
                    </span>
                  </div>
                  <span className="rank-reason">
                    {resolveReasonLabel(entry.reason)}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {opponentLeft ? (
        <div className="opponent-left-badge fade-in">
          <UserX size={18} color="#ef4444" />
          <span>対戦相手が部屋を退出しました。</span>
        </div>
      ) : (
        opponentRematchRequested &&
        !rematchRequested && (
          <div className="rematch-notice-badge fade-in">
            <Sparkles size={16} color="#f5a623" />
            <span>対戦相手が再戦を希望しています！</span>
          </div>
        )
      )}

      {Object.keys(scores).length > 0 && (
        <div className="result-series-score">
          <span>通算勝数: 自分 <b>{myScore}</b> 勝</span>
        </div>
      )}

      <div className="result-actions">
        {!opponentLeft && (
          <button
            className="btn btn-restart"
            onClick={onRestart}
            disabled={rematchRequested}
          >
            <RotateCcw size={18} className="btn-icon" />
            {rematchRequested
              ? '他のプレイヤーの同意を待っています...'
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
