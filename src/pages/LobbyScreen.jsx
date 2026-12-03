import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Key, Copy, Check, Users, RefreshCw, AlertCircle, Play } from 'lucide-react'
import { socket } from '../lib/socket'
import { getPlayerId, setCurrentRoomId } from '../lib/player'

function LobbyScreen() {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState('create') // 'create' | 'join'
  const [passcode, setPasscode] = useState('')
  const [inputPasscode, setInputPasscode] = useState('')
  const [copied, setCopied] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  // プライベート合言葉ルームの参加者リスト
  const [roomPlayers, setRoomPlayers] = useState([])
  const [isHost, setIsHost] = useState(false)

  const timeoutRef = useRef(null)

  const clearResponseTimeout = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }

  const startResponseTimeout = () => {
    clearResponseTimeout()
    setIsSubmitting(true)
    timeoutRef.current = setTimeout(() => {
      setIsSubmitting(false)
      setErrorMessage('サーバーから応答がありません。時間をおいて再度お試しください。')
    }, 5000)
  }

  useEffect(() => {
    const myId = getPlayerId()
    if (activeTab === 'create' && !passcode) {
      startResponseTimeout()
      socket.emit('create_room', { playerId: myId })
    }

    function onRoomCreated({ roomId, players }) {
      clearResponseTimeout()
      setIsSubmitting(false)
      setPasscode(roomId)
      setRoomPlayers(players || [myId])
      setIsHost(true)
      setErrorMessage('')
    }

    function onRoomJoined({ roomId, players }) {
      clearResponseTimeout()
      setIsSubmitting(false)
      setPasscode(roomId)
      setRoomPlayers(players || [])
      // 自分がホスト（先頭プレイヤー）かどうか
      if (players && players[0] === myId) {
        setIsHost(true)
      }
      setErrorMessage('')
    }

    function onMatchFound({ roomId }) {
      clearResponseTimeout()
      setIsSubmitting(false)
      console.log('🟢 プライベートマッチ開始！対戦画面へ移動します:', roomId)
      setCurrentRoomId(roomId)
      navigate('/play/online', { state: { roomId } })
    }

    function onOpponentLeft({ players }) {
      if (players) setRoomPlayers(players)
    }

    function onRoomError({ message }) {
      clearResponseTimeout()
      setIsSubmitting(false)
      setErrorMessage(message)
    }

    socket.on('room_created', onRoomCreated)
    socket.on('room_joined', onRoomJoined)
    socket.on('match_found', onMatchFound)
    socket.on('opponent_left', onOpponentLeft)
    socket.on('room_error', onRoomError)

    return () => {
      clearResponseTimeout()
      socket.off('room_created', onRoomCreated)
      socket.off('room_joined', onRoomJoined)
      socket.off('match_found', onMatchFound)
      socket.off('opponent_left', onOpponentLeft)
      socket.off('room_error', onRoomError)
    }
  }, [activeTab, passcode, navigate])

  const handleCopy = () => {
    if (!passcode) return
    navigator.clipboard.writeText(passcode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleCreateNewCode = () => {
    setErrorMessage('')
    startResponseTimeout()
    socket.emit('create_room', { playerId: getPlayerId() })
  }

  const handleJoinRoom = () => {
    if (inputPasscode.length !== 4 || isSubmitting) return
    setErrorMessage('')
    startResponseTimeout()
    socket.emit('join_room', { roomId: inputPasscode, playerId: getPlayerId() })
  }

  const handleStartGame = () => {
    if (!passcode || roomPlayers.length < 2) return
    socket.emit('start_private_game', { roomId: passcode })
  }

  const handleTabChange = (tab) => {
    setActiveTab(tab)
    setErrorMessage('')
    if (tab === 'create' && !passcode) {
      startResponseTimeout()
      socket.emit('create_room', { playerId: getPlayerId() })
    }
  }

  return (
    <div className="screen page-screen">
      <div className="lobby-tabs">
        <button
          className={`lobby-tab ${activeTab === 'create' ? 'active' : ''}`}
          onClick={() => handleTabChange('create')}
        >
          <Plus size={18} /> 部屋を作る
        </button>
        <button
          className={`lobby-tab ${activeTab === 'join' ? 'active' : ''}`}
          onClick={() => handleTabChange('join')}
        >
          <Key size={18} /> 合言葉で参加
        </button>
      </div>

      {errorMessage && (
        <div className="error-alert fade-in">
          <AlertCircle size={18} />
          <span>{errorMessage}</span>
        </div>
      )}

      {activeTab === 'create' ? (
        <div className="lobby-content fade-in">
          <h3 className="lobby-title">カスタム対戦ルームを作成</h3>
          <p className="lobby-desc">以下の合言葉を対戦相手に共有してください（最大4人）。</p>

          <div className="passcode-box">
            <span className="passcode-label">合言葉</span>
            <div className="passcode-display">
              <span className="passcode-number">{passcode || '----'}</span>
              <button className="btn-copy" onClick={handleCopy} disabled={!passcode} title="コピー">
                {copied ? <Check size={18} color="#10b981" /> : <Copy size={18} />}
              </button>
            </div>
          </div>

          <button
            className="btn btn-secondary-outline btn-sm mb-3"
            onClick={handleCreateNewCode}
            disabled={isSubmitting}
          >
            <RefreshCw size={14} className="icon-mr" />
            新しい合言葉を発行
          </button>

          <div className="lobby-status mb-4">
            <Users size={20} className="pulse-icon" />
            <span>参加者: <b>{roomPlayers.length}</b> / 4 人</span>
          </div>

          {/* ホスト用 開始ボタン */}
          {isHost ? (
            <button
              className="btn btn-submit"
              onClick={handleStartGame}
              disabled={roomPlayers.length < 2}
            >
              <Play size={18} className="icon-mr" />
              {roomPlayers.length < 2 ? '2人以上で開始可能' : 'ゲームを開始する！'}
            </button>
          ) : (
            <div className="waiting-host-notice">
              <p><span>ホストがゲームを開始するのを待っています...</span></p>
            </div>
          )}
        </div>
      ) : (
        <div className="lobby-content fade-in">
          <h3 className="lobby-title">合言葉を入力して参加</h3>
          <p className="lobby-desc">ホストから教えてもらった4桁の合言葉を入力してください。</p>

          <div className="passcode-input-group">
            <input
              type="text"
              maxLength={4}
              placeholder="0000"
              value={inputPasscode}
              onChange={(e) => setInputPasscode(e.target.value)}
              className="passcode-input"
              disabled={isSubmitting}
            />
          </div>

          <button
            className="btn btn-submit"
            disabled={inputPasscode.length !== 4 || isSubmitting}
            onClick={handleJoinRoom}
          >
            {isSubmitting ? '接続中...' : '部屋に入る'}
          </button>
        </div>
      )}
    </div>
  )
}

export default LobbyScreen
