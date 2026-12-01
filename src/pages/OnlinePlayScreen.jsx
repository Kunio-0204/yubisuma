import { useOnlineGameLogic } from '../hooks/useOnlineGameLogic'
import PlayingScreen from '../components/game/PlayingScreen'
import ResultScreen from '../components/game/ResultScreen'
import { AlertTriangle, Swords, Shield, Users, CheckCircle2, RefreshCw } from 'lucide-react'

function OnlinePlayScreen() {
  const { state, actions } = useOnlineGameLogic()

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
            <p className="sub-text"><span>最大15秒待機しています</span></p>
          </div>
        </div>
      )}

      {/* 先攻・後攻希望選択フェーズ (初期レンダリングチラつき防止) */}
      {state.gameState === 'deciding_turn' && (
        <div className="screen page-screen center-content fade-in">
          <div className="preference-card">
            <h2 className="preference-title"><span>対戦準備</span></h2>
            <p className="preference-desc"><span>先攻・後攻の希望を選択してください</span></p>

            {state.preferenceResultMsg ? (
              <div className="preference-result-box fade-in">
                <CheckCircle2 size={44} color="#10b981" />
                <h3 className="result-text"><span>{state.preferenceResultMsg}</span></h3>
                <p className="sub-text"><span>まもなく対戦が開始されます...</span></p>
              </div>
            ) : state.preferenceSubmitted ? (
              <div className="preference-waiting-box fade-in">
                <Users size={36} className="pulse-icon" />
                <p><span>相手の選択を待っています...</span></p>
              </div>
            ) : (
              <div className="preference-buttons">
                <button
                  className="btn btn-preference btn-first"
                  onClick={() => actions.handleSelectPreference('first')}
                >
                  <Swords size={24} />
                  <span>先攻を希望する</span>
                </button>
                <button
                  className="btn btn-preference btn-second"
                  onClick={() => actions.handleSelectPreference('second')}
                >
                  <Shield size={24} />
                  <span>後攻を希望する</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* メイン対戦画面 */}
      {state.gameState === 'playing' && (
        <PlayingScreen state={state} actions={actions} />
      )}

      {/* 最終リザルト画面 (決定的に描画漏れを回避) */}
      {(state.gameState === 'clear' ||
        state.gameState === 'game_over' ||
        (state.gameState !== 'deciding_turn' && state.gameState !== 'playing')) && (
        <ResultScreen state={state} onRestart={actions.handleStartGame} />
      )}
    </div>
  )
}

export default OnlinePlayScreen
