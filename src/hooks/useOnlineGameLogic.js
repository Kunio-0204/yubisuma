import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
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

// サーバーの切断情報から、端末の時計ズレに影響されないローカル期限時刻リストを構築
const buildLocalDisconnectedList = (data, fallbackPlayerStates = []) => {
  const now = Date.now()
  const serverNow = typeof data?.serverTime === 'number' ? data.serverTime : now

  if (Array.isArray(data?.disconnectedPlayers)) {
    return data.disconnectedPlayers.map((entry) => {
      const remainingMs =
        typeof entry.disconnectRemainingMs === 'number'
          ? Math.max(0, entry.disconnectRemainingMs)
          : typeof entry.disconnectDeadline === 'number'
          ? Math.max(0, entry.disconnectDeadline - serverNow)
          : 20000
      return {
        playerId: entry.playerId,
        playerName: entry.playerName || findPlayerName(fallbackPlayerStates, entry.playerId),
        localDeadline: now + remainingMs,
      }
    })
  }

  if (data?.playerId) {
    const remainingMs =
      typeof data.disconnectRemainingMs === 'number'
        ? Math.max(0, data.disconnectRemainingMs)
        : typeof data.disconnectDeadline === 'number'
        ? Math.max(0, data.disconnectDeadline - serverNow)
        : 20000
    return [
      {
        playerId: data.playerId,
        playerName: data.playerName || findPlayerName(fallbackPlayerStates, data.playerId),
        localDeadline: now + remainingMs,
      },
    ]
  }

  // fallback: playerStates 内の disconnectRemainingMs / isOnline から復元
  return (fallbackPlayerStates || [])
    .filter((p) => p.status === 'active' && p.isOnline === false)
    .map((p) => {
      const remainingMs =
        typeof p.disconnectRemainingMs === 'number'
          ? Math.max(0, p.disconnectRemainingMs)
          : typeof p.disconnectDeadline === 'number'
          ? Math.max(0, p.disconnectDeadline - serverNow)
          : 20000
      return {
        playerId: p.playerId,
        playerName: p.playerName || 'プレイヤー',
        localDeadline: now + remainingMs,
      }
    })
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
  const [disconnectedPlayers, setDisconnectedPlayers] = useState([]) // [{ playerId, playerName, localDeadline }]
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [opponentLeft, setOpponentLeft] = useState(false)
  const [surrenderInProgress, setSurrenderInProgress] = useState(false)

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
  const lastDeadlineSyncAtRef = useRef(0)
  const playerStatesRef = useRef(initialPlayerStates)
  const gameStateRef = useRef(initialGameState)
  const roomIdRef = useRef(initialRoomId)
  const turnNumberRef = useRef(0)
  const lastServerTimeRef = useRef(0)
  const playerSelectedActionRef = useRef(null)
  const isDisconnectLockedRef = useRef(false)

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

  // 切断中相手の残り秒数・操作ロック判定を算出
  const disconnectedOpponents = useMemo(() => {
    if (gameState === 'game_over') return []
    return disconnectedPlayers
      .filter((entry) => entry.playerId !== myPlayerId)
      .map((entry) => {
        const remainingMs = Math.max(0, entry.localDeadline - nowTick)
        return {
          ...entry,
          remainingMs,
          remainingSec: Math.ceil(remainingMs / 1000),
        }
      })
  }, [disconnectedPlayers, myPlayerId, nowTick, gameState])

  const disconnectedRemainingMap = useMemo(() => {
    const map = {}
    disconnectedOpponents.forEach((entry) => {
      map[entry.playerId] = entry.remainingSec
    })
    return map
  }, [disconnectedOpponents])

  // 自分以外のアクティブかつオンラインな相手人数
  const onlineActiveOpponentsCount = useMemo(() => {
    return playerStates.filter(
      (p) =>
        p.playerId !== myPlayerId &&
        p.status === 'active' &&
        p.isOnline !== false &&
        disconnectedRemainingMap[p.playerId] === undefined
    ).length
  }, [playerStates, myPlayerId, disconnectedRemainingMap])

  // 1対1対戦、または3〜4人戦で自分以外の生存者全員が切断中の場合は全画面操作ロック
  const isDisconnectLocked =
    gameState !== 'game_over' && disconnectedOpponents.length > 0 && onlineActiveOpponentsCount === 0

  useEffect(() => {
    isDisconnectLockedRef.current = isDisconnectLocked
  }, [isDisconnectLocked])

  // 切断カウントダウンタイマー（250ms更新で1秒刻みを正確に表示＋0秒到達1.5秒後に自動再同期）
  useEffect(() => {
    if (disconnectedPlayers.length === 0 || gameState === 'game_over') return

    const intervalId = setInterval(() => {
      const now = Date.now()
      setNowTick(now)

      const hasExpiredOverGrace = disconnectedPlayers.some(
        (entry) => entry.playerId !== myPlayerId && now - entry.localDeadline >= 1500
      )
      if (hasExpiredOverGrace && now - lastDeadlineSyncAtRef.current >= 2000) {
        lastDeadlineSyncAtRef.current = now
        console.warn('⚠️ 切断カウントダウン0秒経過後に結果未反映のため自動再同期を実行します')
        requestRoomSync('disconnect_deadline_reached')
      }
    }, 250)

    return () => clearInterval(intervalId)
  }, [disconnectedPlayers, gameState, myPlayerId, requestRoomSync])

  // 軽量な定期同期ガード（5秒ごと：待機中または相手切断表示中の取りこぼし防止）
  const shouldRunPeriodicGuard =
    animPhase === 'none' &&
    (disconnectedOpponents.length > 0 ||
      (gameState === 'deciding_turn' && preferenceSubmitted) ||
      (gameState === 'playing' && playerSubmittedAction) ||
      (gameState === 'game_over' && rematchRequested && !opponentLeft))

  useEffect(() => {
    if (!shouldRunPeriodicGuard) return

    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        requestRoomSync('periodic_guard')
      }
    }, 5000)

    return () => clearInterval(intervalId)
  }, [shouldRunPeriodicGuard, requestRoomSync])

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
      setNowTick(Date.now())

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

      // 切断中プレイヤーと残りカウントダウンをサーバー状態から正確に復元
      if (nextPhase === 'game_over') {
        setDisconnectedPlayers([])
      } else {
        setDisconnectedPlayers(buildLocalDisconnectedList(data, nextStates))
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
        setDisconnectedPlayers([])
        setSurrenderInProgress(false)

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

    // 相手の一時切断（サーバー連動カウントダウン開始）
    function onOpponentOffline(data) {
      if (!data) return
      if (typeof data.serverTime === 'number' && data.serverTime < lastServerTimeRef.current) {
        return
      }
      if (typeof data.serverTime === 'number') {
        lastServerTimeRef.current = data.serverTime
      }
      setNowTick(Date.now())
      if (Array.isArray(data.playerStates)) {
        setPlayerStates(data.playerStates)
        playerStatesRef.current = data.playerStates
      }
      const nextDisconnected = buildLocalDisconnectedList(data, data.playerStates || playerStatesRef.current)
      setDisconnectedPlayers(nextDisconnected)
    }

    function onOpponentReconnected(data) {
      if (!data) return
      if (typeof data.serverTime === 'number' && data.serverTime < lastServerTimeRef.current) {
        return
      }
      if (typeof data.serverTime === 'number') {
        lastServerTimeRef.current = data.serverTime
      }
      setNowTick(Date.now())
      if (Array.isArray(data.playerStates)) {
        setPlayerStates(data.playerStates)
        playerStatesRef.current = data.playerStates
      }
      if (Array.isArray(data.disconnectedPlayers)) {
        setDisconnectedPlayers(buildLocalDisconnectedList(data, data.playerStates || playerStatesRef.current))
      } else if (data.playerId) {
        setDisconnectedPlayers((prev) => prev.filter((entry) => entry.playerId !== data.playerId))
      } else {
        setDisconnectedPlayers([])
      }
      if (Array.isArray(data.readyPlayerIds)) {
        const nextReadyMap = {}
        data.readyPlayerIds.forEach((pId) => {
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
      if (Array.isArray(data.disconnectedPlayers)) {
        setDisconnectedPlayers(buildLocalDisconnectedList(data, nextStates))
      } else {
        setDisconnectedPlayers([])
      }

      setPlayerSelectedAction(null)
      setPlayerSelectedCall(null)
      setPlayerSubmittedAction(false)
      setOpponentReadyMap({})
      setTurnActions({})
      setOpponentLeft(false)
      setRematchRequested(false)
      setOpponentRematchRequested(false)
      setCurrentCall(0)
      setRankings([])
      setIsWaiting(false)
      setAnimPhase('none')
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
              setDisconnectedPlayers([])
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
      setTurnCutinMsg('')
      setPreferenceResultMsg('')
      setDisconnectedPlayers([])
      setIsWaiting(false)
      setSurrenderInProgress(false)
      if (Array.isArray(data.playerStates)) {
        setPlayerStates(data.playerStates)
        playerStatesRef.current = data.playerStates
      }
      if (data.rankings) setRankings(data.rankings)
      updateScores(data.scores)
      setLastSyncAt(new Date())
      setLastSyncReason('game_over_result')
      setGameState('game_over')
      gameStateRef.current = 'game_over'
      setMessage('ゲーム終了！')
      setSubMessage(data.message || '最終結果を発表します。')
    }

    function onPlayerDropped(data) {
      if (Array.isArray(data.playerStates)) {
        setPlayerStates(data.playerStates)
        playerStatesRef.current = data.playerStates
      }
      if (Array.isArray(data.disconnectedPlayers)) {
        setDisconnectedPlayers(buildLocalDisconnectedList(data, data.playerStates || playerStatesRef.current))
      } else if (data.playerId) {
        setDisconnectedPlayers((prev) => prev.filter((entry) => entry.playerId !== data.playerId))
      }
      if (data.currentTurnPlayerId) setCurrentTurnPlayerId(data.currentTurnPlayerId)
      setMessage(data.message || 'プレイヤーが脱落しました。')
    }

    function onSurrenderConfirmed() {
      clearAllTimers()
      clearPreferenceFallbackTimer()
      clearSubmitAckTimer()
      setSurrenderInProgress(false)
      clearCurrentRoomId()
      navigate('/home', { replace: true })
    }

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    socket.on('match_found', onMatchFound)
    socket.on('room_sync', onRoomSync)
    socket.on('rejoin_success', onRejoinSuccess)
    socket.on('rejoin_failed', onRoomNotFound)
    socket.on('room_sync_not_found', onRoomNotFound)
    socket.on('opponent_disconnected', onOpponentOffline)
    socket.on('opponent_reconnecting', onOpponentOffline)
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
    socket.on('surrender_confirmed', onSurrenderConfirmed)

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
      socket.off('opponent_disconnected', onOpponentOffline)
      socket.off('opponent_reconnecting', onOpponentOffline)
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
      socket.off('surrender_confirmed', onSurrenderConfirmed)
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
    if (isDisconnectLockedRef.current) return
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
    if (isDisconnectLockedRef.current) return
    if (isWaiting || playerSubmittedAction || gameStateRef.current !== 'playing') return
    setPlayerSelectedAction(action)
  }

  const handlePlayerSubmit = () => {
    if (isDisconnectLockedRef.current) return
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

  const handleSurrender = () => {
    if (surrenderInProgress) return
    if (gameStateRef.current !== 'deciding_turn' && gameStateRef.current !== 'playing') return
    if (!socket.connected) {
      socket.connect()
      setSubMessage('サーバーへ再接続中です。接続後に再度お試しください。')
      return
    }
    setSurrenderInProgress(true)
    socket.emit('surrender_match', {
      roomId: roomIdRef.current,
      playerId: myPlayerId,
    })
    scheduleSubmitAckCheck('surrender')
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
      disconnectedOpponents,
      disconnectedRemainingMap,
      isDisconnectLocked,
      opponentLeft,
      surrenderInProgress,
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
    },
    actions: {
      handleStartGame,
      handleSelectPreference,
      handleSelectAction,
      setPlayerSelectedCall,
      handlePlayerSubmit,
      handleRequestRematch,
      handleManualSync,
      handleSurrender,
    },
  }
}
