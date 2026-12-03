import { useOnlineGameLogic } from '../hooks/useOnlineGameLogic'
import PlayingScreen from '../components/game/PlayingScreen'
import ResultScreen from '../components/game/ResultScreen'
import { AlertTriangle, Users, CheckCircle2, RefreshCw, Trophy } from 'lucide-react'

function OnlinePlayScreen() {
  const { state, actions } = useOnlineGameLogic()
  const { playerStates, turnCutinMsg } = state

  const numPlayers = playerStates.length > 0 ? playerStates.length : 2

  return (
    <div className="game-container">
      {/* 相手切断時のアラートオーバーレイ */}
      {state.opponentDisconnected && (
        <div className="disconnect-overlay fade-in">
          <div className="disconnect-modal">
            <AlertTriangle size={48} color="#ef4444" />
            <h3><span>通信が切断されました</span></h3>
            <p><span>{state.message}</span></p>
            <p className="sub-text"><span>{state.subMessage}</span></p>
          </div>
        </div>
      )}

      {/* 相手再接続中のオーバーレイ */}
      {state.isOpponentReconnecting && !state.opponentDisconnected && (
        <div className="disconnect-overlay fade-in">
          <div className="disconnect-modal" style={{ borderColor: '#f5a623' }}>
            <RefreshCw size={40} className="pulse-icon" color="#f5a623" />
            <h3><span>相手が再接続中です...</span></h3>
            <p className="sub-text"><span>{state.reconnectingMsg || '最大20秒間待機しています'}</span></p>
          </div>
        </div>
      )}

      {/* 順番決定フェーズ (2〜4人対応) */}
      {state.gameState === 'deciding_turn' && (
        <div className="screen page-screen center-content fade-in">
          <div className="preference-card">
            <h2 className="preference-title"><span>対戦準備 ({numPlayers}人マッチ)</span></h2>
            <p className="preference-desc"><span>希望する順番を選択してください</span></p>

            {state.preferenceResultMsg ? (
              <div className="preference-result-box fade-in">
                <CheckCircle2 size={44} color="#10b981" />
                <h3 className="result-text"><span>{state.preferenceResultMsg}</span></h3>
                <p className="sub-text"><span>まもなく対戦が開始されます...</span></p>
              </div>
            ) : state.preferenceSubmitted ? (
              <div className="preference-waiting-box fade-in">
                <Users size={36} className="pulse-icon" />
                <p><span>他のプレイヤーの選択を待っています...</span></p>
              </div>
            ) : (
              <div className="preference-buttons grid-cols">
                {Array.from({ length: numPlayers }).map((_, idx) => {
                  const prefNum = idx + 1
                  const label = numPlayers === 2
                    ? (prefNum === 1 ? '先攻を希望する' : '後攻を希望する')
                    : `${prefNum}番手を希望する`

                  return (
                    <button
                      key={prefNum}
                      className={`btn btn-preference btn-pref-${prefNum}`}
                      onClick={() => actions.handleSelectPreference(prefNum)}
                    >
                      <Trophy size={20} />
                      <span>{label}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 順番決定直後のでかでかカットイン演出 */}
      {turnCutinMsg && (
        <div className="cutin-overlay fade-in">
          <div className="cutin-banner bounce">
            <h2><span>{turnCutinMsg}</span></h2>
          </div>
        </div>
      )}

      {/* メイン対戦画面 */}
      {state.gameState === 'playing' && (
        <PlayingScreen state={state} actions={actions} />
      )}

      {/* 最終リザルト画面 */}
      {state.gameState === 'game_over' && (
        <ResultScreen state={state} onRestart={actions.handleStartGame} />
      )}
    </div>
  )
}

export default OnlinePlayScreen
