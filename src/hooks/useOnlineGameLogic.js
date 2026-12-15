import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { socket } from '../lib/socket'
import { getPlayerId, getPlayerName, getCurrentRoomId, setCurrentRoomId, clearCurrentRoomId } from '../lib/player'

const findPlayerName = (playerStatesList, playerId) => {
  if (!playerId) return 'プレイヤー'
  const found = playerStatesList?.find((p) => p.playerId === playerId)
  return found?.playerName || 'プレイヤー'
}

const isActionValidForHands = (action, hands) => {
  if (!action || action === 'none') return true
  if (!hands) return false
  if (action === 'left') return Boolean(hands.left)
  if (action === 'right') return Boolean(hands.right)
  if (action === 'both') return Boolean(hands.left && hands.right)
  return false
}

export const useOnlineGameLogic = () => {
  const navigate = useNavigate()
  const location = useLocation()

  const initialRoomId = location.state?.roomId || getCurrentRoomId()
  const initialGameState = location.state?.gameState || 'deciding_turn'
  const initialPlayers = Array.isArray(location.state?.players) ? location.state.players : []
  const initialPlayerStates = Array.isArray(location.state?.playerStates) ? location.state.playerStates : []

  // 画面状態: 'deciding_turn' | 'playing' | 'game_over'
  const [gameState, setGameState] = useState(initialGameState)
  const [roomId, setRoomId] = useState(initialRoomId)

  // プレイヤー管理
  const [myPlayerId] = useState(() => getPlayerId())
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

  // 切断・再接続・同期メタ情報
  const [socketConnected, setSocketConnected] = useState(socket.connected)
  const [lastSyncAt, setLastSyncAt] = useState(null)
  const [lastSyncReason, setLastSyncReason] = useState('')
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
  const preferenceFallbackTimerRef = useRef(null)
  const submitAckTimerRef = useRef(null)
  const playerStatesRef = useRef(initialPlayerStates)
  const gameStateRef = useRef(initialGameState)
  const roomIdRef = useRef(initialRoomId)
  const turnNumberRef = useRef(0)
  const lastServerTimeRef = useRef(0)
  const playerSelectedActionRef = useRef(null)

  useEffect(() => {
    playerStatesRef.current = playerStates
  }, [playerStates])

  useEffect(() => {
    gameStateRef.current = gameState
  }, [gameState])

  useEffect(() => {
    roomIdRef.current = roomId
  }, [roomId])

  useEffect(() => {
    playerSelectedActionRef.current = playerSelectedAction
  }, [playerSelectedAction])

  const clearAllTimers = useCallback(() => {
    timerRefs.current.forEach((t) => clearTimeout(t))
    timerRefs.current = []
  }, [])

  const clearPreferenceFallbackTimer = useCallback(() => {
    if (preferenceFallbackTimerRef.current) {
      clearTimeout(preferenceFallbackTimerRef.current)
      preferenceFallbackTimerRef.current = null
    }
  }, [])

  const clearSubmitAckTimer = useCallback(() => {
    if (submitAckTimerRef.current) {
      clearTimeout(submitAckTimerRef.current)
      submitAckTimerRef.current = null
    }
  }, [])

  const addTimer = useCallback((timerId) => {
    timerRefs.current.push(timerId)
  }, [])

  const updateScores = useCallback((scoresObj) => {
    if (!scoresObj) return
    setScores(scoresObj)
    const myId = getPlayerId()
    setMyScore(scoresObj[myId] || 0)
  }, [])

  // サーバー唯一の正（Single Source of Truth）へ最新ルーム状態を要求
  const requestRoomSync = useCallback((reason = 'manual') => {
    const activeRoomId = roomIdRef.current || getCurrentRoomId()
    if (!activeRoomId) return

    if (!socket.connected) {
      console.log(`🔄 未接続のため再接続を開始します (reason=${reason})`)
      socket.connect()
      return
    }

    console.log(`🔄 request_room_sync 送信 [${activeRoomId}] (reason=${reason})`)
    socket.emit('request_room_sync', {
      roomId: activeRoomId,
      playerId: getPlayerId(),
      playerName: getPlayerName(),
      reason,
    })
  }, [])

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

  // ルームID検証＆マウント時の確実な初期同期（遷移直後のイベント取りこぼし対策）
  useEffect(() => {
    const activeRoomId = initialRoomId || getCurrentRoomId()

    if (!activeRoomId) {
      console.warn('⚠️ 有効なルームIDがないため、ホーム画面にリダイレクトします。')
      clearCurrentRoomId()
      navigate('/home', { replace: true })
      return
    }

    setCurrentRoomId(activeRoomId)
    roomIdRef.current = activeRoomId

    // 遷移直後にすでにフェーズが進んでいるケースも含め、必ずサーバーへ最新状態を照合する
    requestRoomSync('mount_sync')
  }, [initialRoomId, navigate, requestRoomSync])

  // スマホ特有のバックグラウンド復帰・ページ復帰・オンライン復帰時の自動再同期
  useEffect(() => {
    const triggerResumeSync = (reason) => {
      if (!roomIdRef.current && !getCurrentRoomId()) return
      if (!socket.connected) {
        socket.connect()
      } else {
        requestRoomSync(reason)
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') {
        triggerResumeSync('visibility_visible')
      }
    }

    function onPageShow() {
      triggerResumeSync('pageshow')
    }

    function onWindowOnline() {
      triggerResumeSync('window_online')
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onWindowOnline)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('online', onWindowOnline)
    }
  }, [requestRoomSync])

  useEffect(() => {
    const myId = myPlayerId

    // サーバーからの完全状態ペイロード（room_sync / rejoin_success）を画面へ強制同期
    function applyRoomSync(data, fallbackSource = 'room_sync') {
      if (!data) return
      if (typeof data.serverTime === 'number' && data.serverTime < lastServerTimeRef.current) {
        return
      }
      if (typeof data.serverTime === 'number') {
        lastServerTimeRef.current = data.serverTime
      }
      clearSubmitAckTimer()

      const reason = data.syncReason || fallbackSource
      const nextPhase = data.phase || data.gameState
      const prevPhase = gameStateRef.current
      const prevTurnNumber = turnNumberRef.current
      const nextTurnNumber = typeof data.turnNumber === 'number' ? data.turnNumber : prevTurnNumber

      console.log(
        `🟢 ルーム状態同期 [${data.roomId || roomIdRef.current}] ${prevPhase} -> ${nextPhase} (turn=${nextTurnNumber}, reason=${reason})`
      )

      setLastSyncAt(new Date())
      setLastSyncReason(reason)
      setSocketConnected(socket.connected)

      if (data.roomId) {
        setRoomId(data.roomId)
        roomIdRef.current = data.roomId
        setCurrentRoomId(data.roomId)
      }

      if (Array.isArray(data.players)) setPlayers(data.players)
      updateScores(data.scores)

      const nextStates = Array.isArray(data.playerStates) ? data.playerStates : playerStatesRef.current
      if (Array.isArray(data.playerStates)) {
        setPlayerStates(data.playerStates)
        playerStatesRef.current = data.playerStates
      }
      if (Array.isArray(data.turnOrder)) setTurnOrder(data.turnOrder)
      if (data.currentTurnPlayerId !== undefined) setCurrentTurnPlayerId(data.currentTurnPlayerId || '')
      if (Array.isArray(data.rankings)) setRankings(data.rankings)

      // 相手オフライン状態の正確な復元
      const offlineOpponent = nextStates.find(
        (p) => p.playerId !== myId && p.status === 'active' && p.isOnline === false
      )
      setIsOpponentReconnecting(Boolean(offlineOpponent))
      if (offlineOpponent) {
        setReconnectingMsg(`${offlineOpponent.playerName || '相手'} が再接続中です...（最大20秒待機）`)
      } else {
        setReconnectingMsg('')
      }

      // 相手の準備完了マップを正確に復元
      const nextReadyMap = {}
      if (Array.isArray(data.readyPlayerIds)) {
        data.readyPlayerIds.forEach((pId) => {
          if (pId !== myId) nextReadyMap[pId] = true
        })
      } else {
        nextStates.forEach((p) => {
          if (p.playerId !== myId && (p.hasSubmittedAction || p.selectedAction !== null)) {
            nextReadyMap[p.playerId] = true
          }
        })
      }
      setOpponentReadyMap(nextReadyMap)

      const myCurrentState = nextStates.find((p) => p.playerId === myId)
      turnNumberRef.current = nextTurnNumber

      if (nextPhase === 'waiting') {
        clearAllTimers()
        clearPreferenceFallbackTimer()
        navigate('/online/lobby', { replace: true })
        return
      }

      if (nextPhase === 'deciding_turn') {
        clearAllTimers()
        setAnimPhase('none')
        setTurnActions({})
        setTurnCutinMsg('')
        setPreferenceResultMsg('')
        setPlayerSelectedAction(null)
        setPlayerSelectedCall(null)
        setPlayerSubmittedAction(false)
        setIsWaiting(false)
        setOpponentDisconnected(false)

        const hasSubmittedPref = Boolean(
          myCurrentState?.hasSubmittedPreference ||
            (myCurrentState?.preference !== null && myCurrentState?.preference !== undefined)
        )
        setPreferenceSubmitted(hasSubmittedPref)
        setTurnPreference(hasSubmittedPref ? myCurrentState?.preference ?? null : null)
        setGameState('deciding_turn')
        gameStateRef.current = 'deciding_turn'
        return
      }

      if (nextPhase === 'playing') {
        clearPreferenceFallbackTimer()
        clearAllTimers()
        setAnimPhase('none')
        setTurnActions({})
        setPreferenceResultMsg('')
        setTurnCutinMsg('')
        setOpponentDisconnected(false)
        setOpponentLeft(false)
        setRematchRequested(false)
        setOpponentRematchRequested(false)

        const hasSubmittedAction = Boolean(
          myCurrentState?.hasSubmittedAction ||
            (myCurrentState?.selectedAction !== null && myCurrentState?.selectedAction !== undefined)
        )

        const phaseOrTurnChanged = prevPhase !== 'playing' || prevTurnNumber !== nextTurnNumber
        const isForceResetSync =
          phaseOrTurnChanged ||
          reason === 'phase_mismatch_repair' ||
          reason === 'invalid_hand_repair' ||
          reason === 'invalid_call_repair' ||
          reason === 'manual_debug' ||
          reason === 'rejoin_room' ||
          reason === 'game_start_sync'

        if (hasSubmittedAction) {
          if (myCurrentState?.selectedAction !== undefined && myCurrentState?.selectedAction !== null) {
            setPlayerSelectedAction(myCurrentState.selectedAction)
          }
          if (myCurrentState?.selectedCall !== undefined) {
            setPlayerSelectedCall(myCurrentState.selectedCall)
          }
          setPlayerSubmittedAction(true)
          setIsWaiting(true)
        } else {
          // サーバー上では未提出なので必ず操作ロックを解除する
          setPlayerSubmittedAction(false)
          setIsWaiting(false)

          const currentSelectionInvalid = !isActionValidForHands(
            playerSelectedActionRef.current,
            myCurrentState?.hands
          )
          if (isForceResetSync || currentSelectionInvalid) {
            setPlayerSelectedAction(null)
            setPlayerSelectedCall(null)
          }
        }

        if (data.currentTurnPlayerId) {
          if (data.currentTurnPlayerId === myId) {
            setMessage('自分のターン！ 予想数と指を選んで勝負！')
          } else {
            const parentName = findPlayerName(nextStates, data.currentTurnPlayerId)
            setMessage(`親 (${parentName}) のターンです。`)
          }
        }
        if (reason !== 'invalid_hand_repair' && reason !== 'invalid_call_repair') {
          setSubMessage('')
        }

        setGameState('playing')
        gameStateRef.current = 'playing'
        return
      }

      if (nextPhase === 'game_over') {
        clearPreferenceFallbackTimer()
        clearAllTimers()
        setAnimPhase('none')
        setTurnActions({})
        setTurnCutinMsg('')
        setPreferenceResultMsg('')
        setPlayerSubmittedAction(false)
        setIsWaiting(false)

        const rematchIds = Array.isArray(data.rematchRequestedPlayerIds) ? data.rematchRequestedPlayerIds : []
        setRematchRequested(rematchIds.includes(myId))
        setOpponentRematchRequested(rematchIds.some((id) => id !== myId))

        setGameState('game_over')
        gameStateRef.current = 'game_over'
      }
    }

    function onConnect() {
      setSocketConnected(true)
      requestRoomSync('socket_connect')
    }

    function onDisconnect() {
      setSocketConnected(false)
    }

    function onMatchFound(data) {
      const prevRoomId = roomIdRef.current
      const sameRoom = Boolean(data.roomId && data.roomId === prevRoomId)

      if (data.roomId) {
        setRoomId(data.roomId)
        roomIdRef.current = data.roomId
        setCurrentRoomId(data.roomId)
      }
      if (data.players) setPlayers(data.players)
      if (data.playerStates) setPlayerStates(data.playerStates)

      // すでに同じ部屋で進行中・終了済みの場合は deciding_turn へ巻き戻さない
      if (sameRoom && (gameStateRef.current === 'playing' || gameStateRef.current === 'game_over')) {
        return
      }
      setGameState(data.gameState || 'deciding_turn')
    }

    function onRoomSync(data) {
      applyRoomSync(data, 'room_sync')
    }

    function onRejoinSuccess(data) {
      applyRoomSync(data, 'rejoin_room')
    }

    function onRoomNotFound({ message: msg } = {}) {
      console.warn('❌ ルーム同期失敗（部屋消失）:', msg)
      clearAllTimers()
      clearPreferenceFallbackTimer()
      clearSubmitAckTimer()
      clearCurrentRoomId()
      navigate('/home', { replace: true })
    }

    function onOpponentReconnecting({ message: msg }) {
      setIsOpponentReconnecting(true)
      setReconnectingMsg(msg || '相手が再接続中です...（最大20秒待機）')
    }

    function onOpponentReconnected({ playerStates: pStates, readyPlayerIds }) {
      setIsOpponentReconnecting(false)
      setReconnectingMsg('')
      if (pStates) setPlayerStates(pStates)
      if (Array.isArray(readyPlayerIds)) {
        const nextReadyMap = {}
        readyPlayerIds.forEach((pId) => {
          if (pId !== myId) nextReadyMap[pId] = true
        })
        setOpponentReadyMap(nextReadyMap)
      }
    }

    function onTurnPreferenceResult(data) {
      clearSubmitAckTimer()
      if (data.roomId) {
        setRoomId(data.roomId)
        roomIdRef.current = data.roomId
        setCurrentRoomId(data.roomId)
      }
      updateScores(data.scores)
      if (data.turnOrder) setTurnOrder(data.turnOrder)
      if (data.currentTurnPlayerId) setCurrentTurnPlayerId(data.currentTurnPlayerId)
      if (typeof data.turnNumber === 'number') turnNumberRef.current = data.turnNumber
      if (data.playerStates) setPlayerStates(data.playerStates)

      const myIndex = data.turnOrder.indexOf(myId)
      const rankText = myIndex !== -1 ? `${myIndex + 1}番手` : '参加'
      setTurnCutinMsg(`あなたは 【${rankText}】 に決定！`)
      setPreferenceResultMsg(`順番が確定しました！`)

      // game_start を取りこぼしても進行不能にならないよう、2.8秒後に自動で最新状態へ同期する
      clearPreferenceFallbackTimer()
      preferenceFallbackTimerRef.current = setTimeout(() => {
        if (gameStateRef.current === 'deciding_turn') {
          console.warn('⚠️ game_start 未受信のため自動でルーム再同期を実行します')
          requestRoomSync('preference_start_fallback')
        }
      }, 2800)
    }

    function onGameStart(data) {
      clearPreferenceFallbackTimer()
      clearSubmitAckTimer()
      clearAllTimers()

      if (data.roomId) {
        setRoomId(data.roomId)
        roomIdRef.current = data.roomId
        setCurrentRoomId(data.roomId)
      }
      updateScores(data.scores)
      if (data.turnOrder) setTurnOrder(data.turnOrder)
      if (data.currentTurnPlayerId) setCurrentTurnPlayerId(data.currentTurnPlayerId)
      if (typeof data.turnNumber === 'number') turnNumberRef.current = data.turnNumber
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
      setPreferenceResultMsg('')
      setLastSyncAt(new Date())
      setLastSyncReason('game_start')

      const isMyTurn = data.currentTurnPlayerId === myId
      if (isMyTurn) {
        setMessage('自分のターン！ 予想数と指を選んで勝負！')
      } else {
        const parentName = findPlayerName(nextStates, data.currentTurnPlayerId)
        setMessage(`親 (${parentName}) のターンを待っています...`)
      }
      setSubMessage('')
      setGameState('playing')
      gameStateRef.current = 'playing'

      // カットインを一定時間後に消す
      const tCutin = setTimeout(() => {
        setTurnCutinMsg('')
      }, 1800)
      addTimer(tCutin)
    }

    function onOpponentReady({ playerId }) {
      if (playerId !== myId) {
        setOpponentReadyMap((prev) => ({ ...prev, [playerId]: true }))
      }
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
      clearSubmitAckTimer()
      setPlayerSubmittedAction(false)
      setIsWaiting(false)
      setSubMessage(msg || '無効な操作です。もう一度選択してください。')
    }

    function onTurnResult(data) {
      clearSubmitAckTimer()
      clearPreferenceFallbackTimer()
      clearAllTimers()
      setOpponentReadyMap({})
      updateScores(data.scores)
      if (typeof data.turnNumber === 'number') turnNumberRef.current = data.turnNumber
      setLastSyncAt(new Date())
      setLastSyncReason('turn_result')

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
              setAnimPhase('none')
              setGameState('game_over')
              gameStateRef.current = 'game_over'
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
      clearAllTimers()
      clearPreferenceFallbackTimer()
      clearSubmitAckTimer()
      setAnimPhase('none')
      if (data.rankings) setRankings(data.rankings)
      updateScores(data.scores)
      setGameState('game_over')
      gameStateRef.current = 'game_over'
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
      clearPreferenceFallbackTimer()
      clearSubmitAckTimer()
      clearCurrentRoomId()
      setOpponentDisconnected(true)
      setMessage(msg || '対戦相手の通信が切断されました。')
      setSubMessage('3秒後にホーム画面に戻ります。')

      const tDisc = setTimeout(() => {
        navigate('/home')
      }, 3000)
      addTimer(tDisc)
    }

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    socket.on('match_found', onMatchFound)
    socket.on('room_sync', onRoomSync)
    socket.on('rejoin_success', onRejoinSuccess)
    socket.on('rejoin_failed', onRoomNotFound)
    socket.on('room_sync_not_found', onRoomNotFound)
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
      clearPreferenceFallbackTimer()
      clearSubmitAckTimer()
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      socket.off('match_found', onMatchFound)
      socket.off('room_sync', onRoomSync)
      socket.off('rejoin_success', onRejoinSuccess)
      socket.off('rejoin_failed', onRoomNotFound)
      socket.off('room_sync_not_found', onRoomNotFound)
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
  }, [
    navigate,
    myPlayerId,
    addTimer,
    clearAllTimers,
    clearPreferenceFallbackTimer,
    clearSubmitAckTimer,
    requestRoomSync,
    updateScores,
  ])

  const scheduleSubmitAckCheck = (reason) => {
    clearSubmitAckTimer()
    submitAckTimerRef.current = setTimeout(() => {
      console.warn(`⚠️ 送信応答タイムアウト (${reason}): 自動で最新状態を再同期します`)
      requestRoomSync(`ack_timeout_${reason}`)
    }, 3500)
  }

  const handleSelectPreference = (pref) => {
    if (preferenceSubmitted || gameStateRef.current !== 'deciding_turn') return
    if (!socket.connected) {
      socket.connect()
      setSubMessage('サーバーへ再接続中です。接続後に自動で同期されます。')
      return
    }
    setTurnPreference(pref)
    setPreferenceSubmitted(true)
    socket.emit('submit_turn_preference', {
      roomId: roomIdRef.current,
      playerId: myPlayerId,
      preference: pref,
    })
    scheduleSubmitAckCheck('preference')
  }

  const handleSelectAction = (action) => {
    if (isWaiting || playerSubmittedAction || gameStateRef.current !== 'playing') return
    setPlayerSelectedAction(action)
  }

  const handlePlayerSubmit = () => {
    if (playerSubmittedAction || isWaiting || gameStateRef.current !== 'playing') return
    if (playerSelectedAction === null) return
    if (currentTurnPlayerId === myPlayerId && playerSelectedCall === null) return
    if (!socket.connected) {
      socket.connect()
      setSubMessage('サーバーへ再接続中です。接続後に自動で同期されます。')
      return
    }

    setPlayerSubmittedAction(true)
    setIsWaiting(true)

    socket.emit('submit_action', {
      roomId: roomIdRef.current,
      playerId: myPlayerId,
      action: playerSelectedAction,
      call: currentTurnPlayerId === myPlayerId ? playerSelectedCall : null,
    })
    scheduleSubmitAckCheck('action')
  }

  const handleRequestRematch = () => {
    if (rematchRequested || opponentLeft || gameStateRef.current !== 'game_over') return
    if (!socket.connected) {
      socket.connect()
      return
    }
    setRematchRequested(true)
    socket.emit('request_rematch', { roomId: roomIdRef.current, playerId: myPlayerId })
    scheduleSubmitAckCheck('rematch')
  }

  const handleStartGame = () => {
    handleRequestRematch()
  }

  const handleManualSync = () => {
    requestRoomSync('manual_debug')
  }

  return {
    state: {
      roomId,
      gameState,
      socketConnected,
      lastSyncAt,
      lastSyncReason,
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
      handleManualSync,
    },
  }
}
