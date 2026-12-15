import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useOnlineGameLogic } from '../hooks/useOnlineGameLogic'
import { isDebugModeEnabled } from '../lib/player'
import PlayingScreen from '../components/game/PlayingScreen'
import ResultScreen from '../components/game/ResultScreen'
import { WifiOff, Users, CheckCircle2, RefreshCw, Trophy, Flag } from 'lucide-react'

function formatSyncTime(date) {
  if (!date) return '--:--:--'
  return date.toLocaleTimeString('ja-JP', { hour12: false })
}

function OnlinePlayScreen() {
  const location = useLocation()
  const { state, actions } = useOnlineGameLogic()
  const { playerStates, turnCutinMsg, disconnectedOpponents = [], isDisconnectLocked } = state
  const [showSurrenderModal, setShowSurrenderModal] = useState(false)

  const isDebugMode = isDebugModeEnabled(location.search)
  const numPlayers = playerStates.length > 0 ? playerStates.length : 2
  const canSurrender =
    (state.gameState === 'deciding_turn' || state.gameState === 'playing') &&
    state.myState?.status === 'active'

  // 全画面ロック時に表示する最長（不戦勝までの）残り秒数
  const lockRemainingSec =
    disconnectedOpponents.length > 0
      ? Math.max(...disconnectedOpponents.map((d) => d.remainingSec))
      : 0

  const handleConfirmSurrender = () => {
    setShowSurrenderModal(false)
    actions.handleSurrender()
  }

  return (
    <div className="game-container">
      {/* 1対1（または他の生存相手全員が切断中）の全画面切断オーバーレイ＆操作ロック */}
      {isDisconnectLocked && (
        <div
          className="disconnect-overlay disconnect-lock-overlay fade-in"
          role="alertdialog"
          aria-modal="true"
          aria-live="assertive"
        >
          <div className="disconnect-modal disconnect-lock-modal">
            <WifiOff size={44} className="pulse-icon" color="#f5a623" />
            <h3>
              <span>
                {disconnectedOpponents.length > 1
                  ? '他のプレイヤーの接続が切れています'
                  : '相手の接続が切れています'}
              </span>
            </h3>
            <p className="sub-text">
              <span>再接続を待っています...</span>
            </p>
            <div className="disconnect-countdown-box">
              {lockRemainingSec > 0 ? (
                <span>
                  あと <b className="disconnect-countdown-sec">{lockRemainingSec}</b> 秒で不戦勝になります
                </span>
              ) : (
                <span>結果を集計しています...</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 降参確認モーダル */}
      {showSurrenderModal && canSurrender && (
        <div
          className="disconnect-overlay surrender-confirm-overlay fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="disconnect-modal surrender-confirm-modal">
            <Flag size={36} color="#ef4444" />
            <h3><span>降参の確認</span></h3>
            <p><span>降参して試合を終了しますか？</span></p>
            {numPlayers > 2 && (
              <p className="sub-text"><span>降参すると敗北扱いとなり、試合から退出します。</span></p>
            )}
            <div className="surrender-modal-actions">
              <button
                type="button"
                className="btn btn-surrender-cancel"
                onClick={() => setShowSurrenderModal(false)}
              >
                キャンセル
              </button>
              <button
                type="button"
                className="btn btn-surrender-confirm"
                disabled={state.surrenderInProgress}
                onClick={handleConfirmSurrender}
              >
                {state.surrenderInProgress ? '送信中...' : '降参する'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 対戦中の控えめな上部ユーティリティバー（降参ボタン） */}
      {canSurrender && (
        <div className="match-top-bar">
          <button
            type="button"
            className="btn-surrender"
            disabled={isDisconnectLocked || state.surrenderInProgress}
            onClick={() => setShowSurrenderModal(true)}
          >
            <Flag size={13} />
            <span>降参</span>
          </button>
        </div>
      )}

      {/* 3〜4人対戦で他のオンライン生存者が残っている場合の非ロック切断バナー */}
      {!isDisconnectLocked && disconnectedOpponents.length > 0 && state.gameState !== 'game_over' && (
        <div className="multi-disconnect-banner fade-in" role="status" aria-live="polite">
          <WifiOff size={15} />
          <span>
            {disconnectedOpponents
              .map((d) => `${d.playerName || '相手'}の接続が切れています（あと ${d.remainingSec} 秒）`)
              .join(' / ')}
          </span>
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
                      disabled={isDisconnectLocked}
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

      {/* スマホ実機向けデバッグオーバーレイ (?debug=1 時のみ表示、切断オーバーレイより最前面) */}
      {isDebugMode && (
        <div className="debug-sync-panel" role="status" aria-live="polite">
          <div className="debug-sync-row">
            <span>conn: <b>{state.socketConnected ? 'ON' : 'OFF'}</b></span>
            <span>room: <b>{state.roomId || '-'}</b></span>
            <span>phase: <b>{state.gameState}{state.animPhase !== 'none' ? `/${state.animPhase}` : ''}</b></span>
          </div>
          <div className="debug-sync-row">
            <span>id: <b>{state.myPlayerId ? state.myPlayerId.slice(0, 12) : '-'}</b></span>
            <span>lastSync: <b>{formatSyncTime(state.lastSyncAt)}</b>{state.lastSyncReason ? ` (${state.lastSyncReason})` : ''}</span>
            <button
              type="button"
              className="debug-sync-btn"
              onClick={actions.handleManualSync}
            >
              <RefreshCw size={12} />
              <span>再同期</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default OnlinePlayScreen
