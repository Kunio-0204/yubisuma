import { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Swords, Users, Key, X, Loader2 } from 'lucide-react'
import { socket } from '../lib/socket'
import { ensureAuthenticatedSession } from '../lib/api'
import { getPlayerId, getPlayerName, getUserId, setCurrentRoomId } from '../lib/player'

function OnlineModeScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const [queuingMode, setQueuingMode] = useState(null) // '1v1' | '4p' | null
  const [queueStatus, setQueueStatus] = useState({ current: 0, target: 2 })

  const queuingModeRef = useRef(null)
  const isMatchedRef = useRef(false)

  useEffect(() => {
    queuingModeRef.current = queuingMode
  }, [queuingMode])

  // 画面離脱時（戻るボタン等）にキュー中であれば自動キャンセル
  useEffect(() => {
    return () => {
      if (queuingModeRef.current && !isMatchedRef.current) {
        socket.emit('leave_queue')
      }
    }
  }, [])

  useEffect(() => {
    function onQueueStatus(data) {
      if (data.mode === (queuingMode === '1v1' ? 'random_1v1' : 'random_4p')) {
        setQueueStatus({ current: data.current, target: data.target })
      }
    }

    function onMatchFound(data) {
      console.log('🟢 ランダムマッチ成立:', data)
      if (data.roomId) {
        isMatchedRef.current = true
        setCurrentRoomId(data.roomId)
        navigate(
          { pathname: '/play/online', search: location.search },
          {
            state: {
              roomId: data.roomId,
              gameState: data.gameState || 'deciding_turn',
              players: data.players || [],
              playerStates: data.playerStates || [],
            },
          }
        )
      }
    }

    socket.on('queue_status', onQueueStatus)
    socket.on('match_found', onMatchFound)

    return () => {
      socket.off('queue_status', onQueueStatus)
      socket.off('match_found', onMatchFound)
    }
  }, [queuingMode, navigate, location.search])

  const handleStartQueue = async (mode) => {
    isMatchedRef.current = false
    queuingModeRef.current = mode
    setQueuingMode(mode)
    setQueueStatus({ current: 1, target: mode === '1v1' ? 2 : 4 })

    if (!getUserId()) {
      await ensureAuthenticatedSession().catch(() => null)
      if (queuingModeRef.current !== mode || isMatchedRef.current) return
    }

    const payload = { playerId: getPlayerId(), playerName: getPlayerName() }
    if (mode === '1v1') {
      socket.emit('join_queue_1v1', payload)
    } else {
      socket.emit('join_queue_4p', payload)
    }
  }

  const handleCancelQueue = () => {
    socket.emit('leave_queue')
    setQueuingMode(null)
  }

  const handleSelectMode = (modeId) => {
    if (modeId === '1v1') {
      handleStartQueue('1v1')
    } else if (modeId === '4p') {
      handleStartQueue('4p')
    } else if (modeId === 'custom') {
      navigate('/online/lobby')
    }
  }

  return (
    <div className="screen page-screen">
      <div className="page-header">
        <h3>モード選択</h3>
        <p className="page-sub">対戦スタイルを選んでください</p>
      </div>

      <div className="online-mode-list">
        {/* 1対1 (ランダムマッチ) - 黄色系 */}
        <div
          className="online-mode-card card-yellow"
          onClick={() => handleSelectMode('1v1')}
        >
          <div className="online-mode-icon icon-yellow">
            <Swords size={26} />
          </div>
          <div className="online-mode-info">
            <div className="online-mode-top">
              <span className="online-mode-title">1対1 (王道)</span>
              <span className="mode-badge badge-primary">人気</span>
            </div>
            <p className="online-mode-desc">タイマンで指スマのガチ勝負！自動マッチング</p>
          </div>
        </div>

        {/* 4人対戦 (ランダムマッチ) - 青色系 & 4色人型アイコン */}
        <div
          className="online-mode-card card-blue"
          onClick={() => handleSelectMode('4p')}
        >
          <div className="online-mode-icon icon-blue multi-user-icon">
            <div className="mini-avatars">
              <span className="dot-avatar bg-blue-500" title="プレイヤー1" />
              <span className="dot-avatar bg-red-500" title="プレイヤー2" />
              <span className="dot-avatar bg-green-500" title="プレイヤー3" />
              <span className="dot-avatar bg-yellow-500" title="プレイヤー4" />
            </div>
            <Users size={22} />
          </div>
          <div className="online-mode-info">
            <div className="online-mode-top">
              <span className="online-mode-title">4人対戦バトル</span>
              <span className="mode-badge badge-blue">サバイバル</span>
            </div>
            <p className="online-mode-desc">最大4人で生き残りをかけた激闘！</p>
          </div>
        </div>

        {/* カスタム対戦 (プライベートマッチ) - 紫色系 */}
        <div
          className="online-mode-card card-purple"
          onClick={() => handleSelectMode('custom')}
        >
          <div className="online-mode-icon icon-purple">
            <Key size={24} />
          </div>
          <div className="online-mode-info">
            <div className="online-mode-top">
              <span className="online-mode-title">カスタム対戦 (合言葉)</span>
              <span className="mode-badge badge-purple">2〜4人</span>
            </div>
            <p className="online-mode-desc">合言葉を作って友達や仲間とプライベート対戦！</p>
          </div>
        </div>
      </div>

      {/* キュー待機中モーダル */}
      {queuingMode && (
        <div className="disconnect-overlay fade-in">
          <div className="disconnect-modal queue-modal">
            <Loader2 size={48} className="pulse-icon text-primary" />
            <h3><span>マッチング中...</span></h3>
            <p className="queue-status-text">
              <span>現在 <b>{queueStatus.current}</b> / {queueStatus.target} 人</span>
            </p>
            <p className="sub-text"><span>対戦相手を探しています。しばらくお待ちください。</span></p>

            <button className="btn btn-danger-outline btn-cancel-queue" onClick={handleCancelQueue}>
              <X size={18} />
              <span>キャンセルして戻る</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default OnlineModeScreen
