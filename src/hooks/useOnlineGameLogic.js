import { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { socket } from '../lib/socket'
import { getPlayerId, getPlayerName, getCurrentRoomId, setCurrentRoomId, clearCurrentRoomId } from '../lib/player'

const findPlayerName = (playerStatesList, playerId) => {
  if (!playerId) return 'プレイヤー'
  const found = playerStatesList?.find((p) => p.playerId === playerId)
  return found?.playerName || 'プレイヤー'
}

export const useOnlineGameLogic = () => {
  const navigate = useNavigate()
  const location = useLocation()

  const initialRoomId = location.state?.roomId || getCurrentRoomId()
  const initialPlayers = Array.isArray(location.state?.players) ? location.state.players : []
  const initialPlayerStates = Array.isArray(location.state?.playerStates) ? location.state.playerStates : []

  // 画面状態: 'deciding_turn' | 'playing' | 'game_over'
  const [gameState, setGameState] = useState('deciding_turn')
  const [roomId, setRoomId] = useState(initialRoomId)

  // プレイヤー管理
  const [myPlayerId, setMyPlayerId] = useState(getPlayerId())
  const [players, setPlayers] = useState(initialPlayers)
  const [playerStates, setPlayerStates] = useState(initialPlayerStates)
  const [turnOrder, setTurnOrder] = useState([])
  const [currentTurnPlayerId, setCurrentTurnPlayerId] = useState('')
  const [rankings, setRankings] = useState([])

  // 希望順位選択 (1〜N)
  const [turnPreference, setTurnPreference] = useState(null)
  const [preferenceSubmitted, setPreferenceSubmitted] = useState(false)
  const [preferenceResultMsg, setPreferenceResultMsg] = useState('')
  const [turnCutinMsg, setTurnCutinMsg] = useState('') // 「あなたは X番手！」カットイン

  // スコア管理
  const [myScore, setMyScore] = useState(0)
  const [scores, setScores] = useState({})

  // アクション選択
  const [playerSelectedAction, setPlayerSelectedAction] = useState(null)
  const [playerSelectedCall, setPlayerSelectedCall] = useState(null)
  const [playerSubmittedAction, setPlayerSubmittedAction] = useState(false)
  const [opponentReadyMap, setOpponentReadyMap] = useState({}) // pId -> boolean
  const [turnActions, setTurnActions] = useState({}) // 演出表示用: pId -> 'none'|'left'|'right'|'both'|null

  // 切断・再接続
  const [isOpponentReconnecting, setIsOpponentReconnecting] = useState(false)
  const [reconnectingMsg, setReconnectingMsg] = useState('')
  const [opponentDisconnected, setOpponentDisconnected] = useState(false)
  const [opponentLeft, setOpponentLeft] = useState(false)

  // リマッチ
  const [rematchRequested, setRematchRequested] = useState(false)
  const [opponentRematchRequested, setOpponentRematchRequested] = useState(false)

  // 演出
  const [currentCall, setCurrentCall] = useState(0)
  const [message, setMessage] = useState('対戦相手と接続されました')
  const [subMessage, setSubMessage] = useState('')
  const [animPhase, setAnimPhase] = useState('none') // 'none' | 'isse_no_de' | 'call_number' | 'show_hands'
  const [isWaiting, setIsWaiting] = useState(false)

  const timerRefs = useRef([])
  const playerStatesRef = useRef(initialPlayerStates)

  useEffect(() => {
    playerStatesRef.current = playerStates
  }, [playerStates])

  const clearAllTimers = () => {
    timerRefs.current.forEach((t) => clearTimeout(t))
    timerRefs.current = []
  }

  const addTimer = (timerId) => {
    timerRefs.current.push(timerId)
  }

  const updateScores = (scoresObj) => {
    if (!scoresObj) return
    setScores(scoresObj)
    const myId = getPlayerId()
    setMyScore(scoresObj[myId] || 0)
  }

  // 自分のPlayerStateを取得
  const myState = playerStates.find((p) => p.playerId === myPlayerId) || {
    playerId: myPlayerId,
    playerName: getPlayerName(),
    hands: { left: true, right: true },
    status: 'active',
  }

  // 現在アクティブな全員の残り指の合計 (宣言の最大値)
  const totalActiveFingers = playerStates.reduce((sum, p) => {
    if (p.status === 'active') {
      const hands = p.hands
      return sum + (hands.left ? 1 : 0) + (hands.right ? 1 : 0)
    }
    return sum
  }, 0)

  // 直アクセス・リロード復帰・playerStates欠落時の自動同期判定
  useEffect(() => {
    const activeRoomId = initialRoomId || getCurrentRoomId()

    if (!activeRoomId) {
      console.warn('⚠️ 有効なルームIDがないため、ホーム画面にリダイレクトします。')
      clearCurrentRoomId()
      navigate('/home', { replace: true })
      return
    }

    setCurrentRoomId(activeRoomId)
    setRoomId(activeRoomId)

    if (!location.state?.roomId || initialPlayerStates.length === 0) {
      console.log('🔄 状態同期/リロード復帰: rejoin_room を送信します [', activeRoomId, ']')
      socket.emit('rejoin_room', {
        roomId: activeRoomId,
        playerId: getPlayerId(),
        playerName: getPlayerName(),
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRoomId, location.state, navigate])

  useEffect(() => {
    const myId = getPlayerId()
    setMyPlayerId(myId)

    function onMatchFound(data) {
      if (data.roomId) {
        setRoomId(data.roomId)
        setCurrentRoomId(data.roomId)
      }
      if (data.players) setPlayers(data.players)
      if (data.playerStates) setPlayerStates(data.playerStates)
      setGameState('deciding_turn')
    }

    function onRejoinSuccess(data) {
      console.log('🟢 復帰成功:', data)
      setIsOpponentReconnecting(false)
      if (data.roomId) {
        setRoomId(data.roomId)
        setCurrentRoomId(data.roomId)
      }
      updateScores(data.scores)
      const nextStates = data.playerStates || playerStatesRef.current
      if (data.playerStates) setPlayerStates(data.playerStates)
      if (data.turnOrder) setTurnOrder(data.turnOrder)
      if (data.currentTurnPlayerId) setCurrentTurnPlayerId(data.currentTurnPlayerId)
      if (data.gameState) setGameState(data.gameState)
      if (data.rankings) setRankings(data.rankings)

      const myCurrentState = nextStates?.find((p) => p.playerId === myId)
      if (myCurrentState) {
        if (myCurrentState.preference !== null) {
          setTurnPreference(myCurrentState.preference)
          setPreferenceSubmitted(true)
        }
        if (myCurrentState.selectedAction !== null) {
          setPlayerSelectedAction(myCurrentState.selectedAction)
          setPlayerSubmittedAction(true)
          setIsWaiting(true)
        }
      }

      if (data.gameState === 'playing' && data.currentTurnPlayerId) {
        if (data.currentTurnPlayerId === myId) {
          setMessage('自分のターン！ 予想数と指を選んで勝負！')
        } else {
          const parentName = findPlayerName(nextStates, data.currentTurnPlayerId)
          setMessage(`親 (${parentName}) のターンです。`)
        }
      }
    }

    function onRejoinFailed({ message: msg }) {
      console.warn('❌ 復帰失敗:', msg)
      clearCurrentRoomId()
      navigate('/home', { replace: true })
    }

    function onOpponentReconnecting({ message: msg }) {
      setIsOpponentReconnecting(true)
      setReconnectingMsg(msg || '相手が再接続中です...（最大20秒待機）')
    }

    function onOpponentReconnected({ playerStates: pStates }) {
      setIsOpponentReconnecting(false)
      if (pStates) setPlayerStates(pStates)
    }

    function onTurnPreferenceResult(data) {
      if (data.roomId) {
        setRoomId(data.roomId)
        setCurrentRoomId(data.roomId)
      }
      updateScores(data.scores)
      if (data.turnOrder) setTurnOrder(data.turnOrder)
      if (data.playerStates) setPlayerStates(data.playerStates)

      const myIndex = data.turnOrder.indexOf(myId)
      const rankText = myIndex !== -1 ? `${myIndex + 1}番手` : '参加'
      setTurnCutinMsg(`あなたは 【${rankText}】 に決定！`)
      setPreferenceResultMsg(`順番が確定しました！`)
    }

    function onGameStart(data) {
      if (data.roomId) {
        setRoomId(data.roomId)
        setCurrentRoomId(data.roomId)
      }
      updateScores(data.scores)
      if (data.turnOrder) setTurnOrder(data.turnOrder)
      if (data.currentTurnPlayerId) setCurrentTurnPlayerId(data.currentTurnPlayerId)
      const nextStates = data.players || playerStatesRef.current
      if (data.players) setPlayerStates(data.players)

      setPlayerSelectedAction(null)
      setPlayerSelectedCall(null)
      setPlayerSubmittedAction(false)
      setOpponentReadyMap({})
      setTurnActions({})
      setOpponentLeft(false)
      setIsOpponentReconnecting(false)
      setRematchRequested(false)
      setOpponentRematchRequested(false)
      setCurrentCall(0)
      setRankings([])
      setIsWaiting(false)
      setAnimPhase('none')
      setOpponentDisconnected(false)

      const isMyTurn = data.currentTurnPlayerId === myId
      if (isMyTurn) {
        setMessage('自分のターン！ 予想数と指を選んで勝負！')
      } else {
        const parentName = findPlayerName(nextStates, data.currentTurnPlayerId)
        setMessage(`親 (${parentName}) のターンを待っています...`)
      }
      setSubMessage('')
      setGameState('playing')

      // カットインを一定時間後に消す
      const tCutin = setTimeout(() => {
        setTurnCutinMsg('')
      }, 2000)
      addTimer(tCutin)
    }

    function onOpponentReady({ playerId }) {
      setOpponentReadyMap((prev) => ({ ...prev, [playerId]: true }))
    }

    function onRematchWaiting() {
      setOpponentRematchRequested(true)
    }

    function onOpponentLeft(data) {
      setOpponentLeft(true)
      if (data?.playerStates) setPlayerStates(data.playerStates)
      if (data?.message) setSubMessage(data.message)
    }

    function onActionError({ message: msg }) {
      setPlayerSubmittedAction(false)
      setIsWaiting(false)
      setSubMessage(msg || '無効な操作です。もう一度選択してください。')
    }

    function onTurnResult(data) {
      setOpponentReadyMap({})
      updateScores(data.scores)

      // 演出用にリセット前の各プレイヤーのアクションを保存（handsはまだ減らさない）
      const resolvedActions = data.turnActions
        ? { ...data.turnActions }
        : (data.playerStates || []).reduce((acc, p) => {
            acc[p.playerId] = p.selectedAction
            return acc
          }, {})
      setTurnActions(resolvedActions)

      setCurrentCall(data.currentCall)
      setIsWaiting(true)
      setAnimPhase('isse_no_de')

      const t1 = setTimeout(() => {
        setAnimPhase('call_number')

        const t2 = setTimeout(() => {
          setAnimPhase('show_hands')

          // 結果表示タイミングで初めて減少後の hands・順位を反映
          if (data.playerStates) setPlayerStates(data.playerStates)
          if (data.rankings) setRankings(data.rankings)

          const attackerName =
            data.attackerPlayerName || findPlayerName(data.playerStates || playerStatesRef.current, data.attackerPlayerId)

          if (data.isMatch) {
            if (data.attackerPlayerId === myId) {
              setMessage('お見事！ 的中！')
              setSubMessage(`自分の手が1本減った！（合計 ${data.calculatedTotal} 本）`)
            } else {
              setMessage(`${attackerName} の的中！`)
              setSubMessage(`${attackerName} の手が1本減った！（合計 ${data.calculatedTotal} 本）`)
            }
          } else {
            setMessage('外れ！')
            setSubMessage(`合計は ${data.calculatedTotal} 本だった！`)
          }

          if (data.isGameOver) {
            const tOver = setTimeout(() => {
              setGameState('game_over')
            }, 2500)
            addTimer(tOver)
            return
          }

          const t3 = setTimeout(() => {
            if (data.nextTurnPlayerId) setCurrentTurnPlayerId(data.nextTurnPlayerId)
            setAnimPhase('none')
            setTurnActions({})
            setPlayerSelectedAction(null)
            setPlayerSelectedCall(null)
            setPlayerSubmittedAction(false)
            setOpponentReadyMap({})

            const isMyTurn = data.nextTurnPlayerId === myId
            if (isMyTurn) {
              setMessage('自分のターン！ 予想数と指を選んで勝負！')
            } else {
              const nextParentName = findPlayerName(data.playerStates || playerStatesRef.current, data.nextTurnPlayerId)
              setMessage(`親 (${nextParentName}) のターンです。`)
            }
            setSubMessage('')
            setIsWaiting(false)
          }, 2500)
          addTimer(t3)

        }, 1000)
        addTimer(t2)

      }, 1200)
      addTimer(t1)
    }

    function onGameOverResult(data) {
      if (data.rankings) setRankings(data.rankings)
      updateScores(data.scores)
      setGameState('game_over')
      setMessage('ゲーム終了！')
      setSubMessage(data.message || '最終結果を発表します。')
    }

    function onPlayerDropped(data) {
      if (data.playerStates) setPlayerStates(data.playerStates)
      if (data.currentTurnPlayerId) setCurrentTurnPlayerId(data.currentTurnPlayerId)
      setMessage(data.message || 'プレイヤーが脱落しました。')
    }

    function onOpponentDisconnected({ message: msg }) {
      clearAllTimers()
      clearCurrentRoomId()
      setOpponentDisconnected(true)
      setMessage(msg || '対戦相手の通信が切断されました。')
      setSubMessage('3秒後にホーム画面に戻ります。')

      const tDisc = setTimeout(() => {
        navigate('/home')
      }, 3000)
      addTimer(tDisc)
    }

    socket.on('match_found', onMatchFound)
    socket.on('room_joined', onMatchFound)
    socket.on('rejoin_success', onRejoinSuccess)
    socket.on('rejoin_failed', onRejoinFailed)
    socket.on('opponent_reconnecting', onOpponentReconnecting)
    socket.on('opponent_reconnected', onOpponentReconnected)
    socket.on('turn_preference_result', onTurnPreferenceResult)
    socket.on('game_start', onGameStart)
    socket.on('opponent_ready', onOpponentReady)
    socket.on('rematch_waiting', onRematchWaiting)
    socket.on('opponent_left', onOpponentLeft)
    socket.on('action_error', onActionError)
    socket.on('turn_result', onTurnResult)
    socket.on('game_over_result', onGameOverResult)
    socket.on('player_dropped', onPlayerDropped)
    socket.on('opponent_disconnected', onOpponentDisconnected)

    return () => {
      clearAllTimers()
      socket.off('match_found', onMatchFound)
      socket.off('room_joined', onMatchFound)
      socket.off('rejoin_success', onRejoinSuccess)
      socket.off('rejoin_failed', onRejoinFailed)
      socket.off('opponent_reconnecting', onOpponentReconnecting)
      socket.off('opponent_reconnected', onOpponentReconnected)
      socket.off('turn_preference_result', onTurnPreferenceResult)
      socket.off('game_start', onGameStart)
      socket.off('opponent_ready', onOpponentReady)
      socket.off('rematch_waiting', onRematchWaiting)
      socket.off('opponent_left', onOpponentLeft)
      socket.off('action_error', onActionError)
      socket.off('turn_result', onTurnResult)
      socket.off('game_over_result', onGameOverResult)
      socket.off('player_dropped', onPlayerDropped)
      socket.off('opponent_disconnected', onOpponentDisconnected)
    }
  }, [navigate, myPlayerId])

  const handleSelectPreference = (pref) => {
    if (preferenceSubmitted) return
    setTurnPreference(pref)
    setPreferenceSubmitted(true)
    socket.emit('submit_turn_preference', {
      roomId,
      playerId: myPlayerId,
      preference: pref,
    })
  }

  const handleSelectAction = (action) => {
    if (isWaiting || playerSubmittedAction) return
    setPlayerSelectedAction(action)
  }

  const handlePlayerSubmit = () => {
    if (playerSubmittedAction || isWaiting) return
    if (playerSelectedAction === null) return
    if (currentTurnPlayerId === myPlayerId && playerSelectedCall === null) return

    setPlayerSubmittedAction(true)
    setIsWaiting(true)

    socket.emit('submit_action', {
      roomId,
      playerId: myPlayerId,
      action: playerSelectedAction,
      call: currentTurnPlayerId === myPlayerId ? playerSelectedCall : null,
    })
  }

  const handleRequestRematch = () => {
    if (rematchRequested || opponentLeft) return
    setRematchRequested(true)
    socket.emit('request_rematch', { roomId, playerId: myPlayerId })
  }

  const handleStartGame = () => {
    handleRequestRematch()
  }

  return {
    state: {
      gameState,
      myPlayerId,
      players,
      playerStates,
      turnOrder,
      currentTurnPlayerId,
      rankings,
      turnPreference,
      preferenceSubmitted,
      preferenceResultMsg,
      turnCutinMsg,
      myScore,
      scores,
      playerSelectedAction,
      playerSelectedCall,
      playerSubmittedAction,
      opponentReadyMap,
      turnActions,
      isOpponentReconnecting,
      reconnectingMsg,
      opponentLeft,
      rematchRequested,
      opponentRematchRequested,
      currentCall,
      message,
      subMessage,
      winner: rankings.find((r) => r.rank === 1)?.playerId === myPlayerId ? 'player' : 'enemy',
      isWaiting,
      animPhase,
      totalActiveFingers,
      myState,
      opponentDisconnected,
    },
    actions: {
      handleStartGame,
      handleSelectPreference,
      handleSelectAction,
      setPlayerSelectedCall,
      handlePlayerSubmit,
      handleRequestRematch,
    },
  }
}
