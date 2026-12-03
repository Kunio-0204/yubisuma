import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Key, Copy, Check, Users, RefreshCw, AlertCircle, Play } from 'lucide-react'
import { socket } from '../lib/socket'
import { getPlayerId, getPlayerName, setCurrentRoomId, clearCurrentRoomId } from '../lib/player'

function LobbyScreen() {
  const navigate = useNavigate()
  const myId = getPlayerId()
  const [activeTab, setActiveTab] = useState('create') // 'create' | 'join'
  const [passcode, setPasscode] = useState('')
  const [inputPasscode, setInputPasscode] = useState('')
  const [copied, setCopied] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  // プライベート合言葉ルームの参加者リスト
  const [roomPlayers, setRoomPlayers] = useState([])
  const [roomPlayerStates, setRoomPlayerStates] = useState([])
  const [isHost, setIsHost] = useState(false)

  const timeoutRef = useRef(null)
  const isMatchedRef = useRef(false)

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

  // 画面離脱時（戻るボタン等で対戦開始せずに抜けた場合）のクリーンアップ
  useEffect(() => {
    return () => {
      if (!isMatchedRef.current) {
        socket.emit('leave_room')
        clearCurrentRoomId()
      }
    }
  }, [])

  useEffect(() => {
    const currentMyId = getPlayerId()
    if (activeTab === 'create' && !passcode) {
      startResponseTimeout()
      socket.emit('create_room', { playerId: currentMyId, playerName: getPlayerName() })
    }

    function onRoomCreated({ roomId, players, playerStates }) {
      clearResponseTimeout()
      setIsSubmitting(false)
      setPasscode(roomId)
      setRoomPlayers(players || [currentMyId])
      setRoomPlayerStates(playerStates || [])
      setIsHost(true)
      setErrorMessage('')
    }

    function onRoomJoined({ roomId, players, playerStates }) {
      clearResponseTimeout()
      setIsSubmitting(false)
      setPasscode(roomId)
      setRoomPlayers(players || [])
      setRoomPlayerStates(playerStates || [])
      // 自分がホスト（先頭プレイヤー）かどうか
      const hostCheck = Boolean(players && players[0] === currentMyId)
      setIsHost(hostCheck)
      // 参加成功後は待機ビュー（参加者一覧＆開始待ち）へ切り替え
      setActiveTab('create')
      setErrorMessage('')
    }

    function onMatchFound(data) {
      clearResponseTimeout()
      setIsSubmitting(false)
      isMatchedRef.current = true
      console.log('🟢 プライベートマッチ開始！対戦画面へ移動します:', data.roomId)
      setCurrentRoomId(data.roomId)
      navigate('/play/online', {
        state: {
          roomId: data.roomId,
          players: data.players || [],
          playerStates: data.playerStates || [],
        },
      })
    }

    function onOpponentLeft({ players, playerStates }) {
      if (players) {
        setRoomPlayers(players)
        if (players[0] === currentMyId) {
          setIsHost(true)
        }
      }
      if (playerStates) setRoomPlayerStates(playerStates)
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
    socket.emit('create_room', { playerId: getPlayerId(), playerName: getPlayerName() })
  }

  const handleJoinRoom = () => {
    if (inputPasscode.length !== 4 || isSubmitting) return
    setErrorMessage('')
    startResponseTimeout()
    socket.emit('join_room', {
      roomId: inputPasscode,
      playerId: getPlayerId(),
      playerName: getPlayerName(),
    })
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
      socket.emit('create_room', { playerId: getPlayerId(), playerName: getPlayerName() })
    }
  }

  // 表示用の参加者リスト（playerStates優先、なければroomPlayersから補完）
  const participantList =
    roomPlayerStates.length > 0
      ? roomPlayerStates
      : roomPlayers.map((pId) => ({ playerId: pId, playerName: pId === myId ? getPlayerName() : 'プレイヤー' }))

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
          <h3 className="lobby-title">{isHost ? 'カスタム対戦ルームを作成' : 'カスタム対戦ルームに参加中'}</h3>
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

          {isHost && (
            <button
              className="btn btn-secondary-outline btn-sm mb-3"
              onClick={handleCreateNewCode}
              disabled={isSubmitting}
            >
              <RefreshCw size={14} className="icon-mr" />
              新しい合言葉を発行
            </button>
          )}

          <div className="lobby-status mb-4">
            <Users size={20} className="pulse-icon" />
            <span>参加者: <b>{roomPlayers.length}</b> / 4 人</span>
          </div>

          {/* 参加者名一覧 */}
          {participantList.length > 0 && (
            <div className="rankings-box fade-in" style={{ width: '100%', maxWidth: '340px', marginBottom: '16px' }}>
              <ul className="rankings-list">
                {participantList.map((p, idx) => {
                  const isMe = p.playerId === myId
                  const isRoomHost = idx === 0
                  return (
                    <li key={p.playerId} className={`ranking-item ${isMe ? 'ranking-me' : ''}`}>
                      <div className="ranking-left">
                        <span className="rank-badge">{isRoomHost ? 'ホスト' : `参加者${idx + 1}`}</span>
                        <span className="rank-player-id">
                          {p.playerName || 'プレイヤー'}
                          {isMe ? ' (あなた)' : ''}
                        </span>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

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
