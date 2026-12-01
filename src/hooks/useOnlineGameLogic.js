import { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { socket } from '../lib/socket'
import { getPlayerId, getCurrentRoomId, setCurrentRoomId, clearCurrentRoomId } from '../lib/player'

export const useOnlineGameLogic = () => {
  const navigate = useNavigate()
  const location = useLocation()

  // ルームIDの特定 (Router State または sessionStorage)
  const initialRoomId = location.state?.roomId || getCurrentRoomId()

  // 画面状態: 'deciding_turn' | 'playing' | 'clear' | 'game_over'
  const [gameState, setGameState] = useState('deciding_turn')
  const [roomId, setRoomId] = useState(initialRoomId)

  // 先攻・後攻希望
  const [turnPreference, setTurnPreference] = useState(null)
  const [preferenceSubmitted, setPreferenceSubmitted] = useState(false)
  const [preferenceResultMsg, setPreferenceResultMsg] = useState('')

  // ターン状態: 'player' | 'enemy'
  const [turn, setTurn] = useState('player')

  // スコア管理
  const [myScore, setMyScore] = useState(0)
  const [enemyScore, setEnemyScore] = useState(0)

  // プレイヤーのアクティブな手 (左右)
  const [playerActiveHands, setPlayerActiveHands] = useState({ left: true, right: true })
  // 相手のアクティブな手 (左右)
  const [enemyActiveHands, setEnemyActiveHands] = useState({ left: true, right: true })

  // 今回の勝負で実際に表示する指の上げ方 ('none' | 'left' | 'right' | 'both')
  const [playerAction, setPlayerAction] = useState('none')
  const [enemyAction, setEnemyAction] = useState('none')

  // 現在プレイヤーが選択中のアクション (仮決定)
  const [playerSelectedAction, setPlayerSelectedAction] = useState(null)
  // 現在プレイヤーが選択中のコール数 (仮決定)
  const [playerSelectedCall, setPlayerSelectedCall] = useState(null)

  // プレイヤーが決定ボタンを押したかどうかの状態
  const [playerSubmittedAction, setPlayerSubmittedAction] = useState(false)

  // 相手が準備完了したかどうかのフラグ (吹き出し用)
  const [opponentReady, setOpponentReady] = useState(false)

  // 相手が再接続中かどうかのフラグ
  const [isOpponentReconnecting, setIsOpponentReconnecting] = useState(false)
  const [reconnectingMsg, setReconnectingMsg] = useState('')

  // 相手が退出したかどうかのフラグ
  const [opponentLeft, setOpponentLeft] = useState(false)

  // リマッチ状態
  const [rematchRequested, setRematchRequested] = useState(false)
  const [opponentRematchRequested, setOpponentRematchRequested] = useState(false)

  // 演出フェーズで使われるコール数
  const [currentCall, setCurrentCall] = useState(0)

  // メッセージ管理
  const [message, setMessage] = useState('対戦相手と接続されました')
  const [subMessage, setSubMessage] = useState('')

  // 勝者: 'player' | 'enemy' | null
  const [winner, setWinner] = useState(null)

  // 演出中・通信待ちの操作ブロックフラグ
  const [isWaiting, setIsWaiting] = useState(false)

  // 演出フェーズ: 'none' | 'isse_no_de' | 'call_number' | 'show_hands'
  const [animPhase, setAnimPhase] = useState('none')

  // 切断フラグ
  const [opponentDisconnected, setOpponentDisconnected] = useState(false)

  // タイマー参照
  const timerRefs = useRef([])

  const clearAllTimers = () => {
    timerRefs.current.forEach((t) => clearTimeout(t))
    timerRefs.current = []
  }

  const addTimer = (timerId) => {
    timerRefs.current.push(timerId)
  }

  const getHandCount = (hands) => {
    return (hands.left ? 1 : 0) + (hands.right ? 1 : 0)
  }

  const playerHandsCount = getHandCount(playerActiveHands)
  const enemyHandsCount = getHandCount(enemyActiveHands)
  const totalHandsCount = playerHandsCount + enemyHandsCount

  const updateScores = (scoresObj) => {
    if (!scoresObj) return
    const myId = getPlayerId()
    const myS = scoresObj[myId] || 0
    const opId = Object.keys(scoresObj).find((id) => id !== myId)
    const opS = opId ? scoresObj[opId] || 0 : 0
    setMyScore(myS)
    setEnemyScore(opS)
  }

  // 直アクセス・リロード復帰の判定
  useEffect(() => {
    const activeRoomId = initialRoomId || getCurrentRoomId()

    if (!activeRoomId) {
      console.warn('⚠️ 有効なルームIDがないため、ホーム画面にリダイレクトします。')
      clearCurrentRoomId()
      navigate('/home', { replace: true })
      return
    }

    // セッションストレージに記録
    setCurrentRoomId(activeRoomId)
    setRoomId(activeRoomId)

    // リロード復帰を試行
    if (!location.state?.roomId) {
      console.log('🔄 リロード検知: ルーム復帰を送信します [', activeRoomId, ']')
      socket.emit('rejoin_room', {
        roomId: activeRoomId,
        playerId: getPlayerId(),
      })
    }
  }, [initialRoomId, location.state, navigate])

  useEffect(() => {
    // 復帰成功
    function onRejoinSuccess(data) {
      console.log('🟢 復帰成功:', data)
      setIsOpponentReconnecting(false)
      const myId = getPlayerId()
      if (data.roomId) {
        setRoomId(data.roomId)
        setCurrentRoomId(data.roomId)
      }

      updateScores(data.scores)

      const myState = data.playerStates.find((p) => p.playerId === myId)
      const opState = data.playerStates.find((p) => p.playerId !== myId)

      if (myState) {
        setPlayerActiveHands(myState.hands)
        if (myState.selectedAction !== null) {
          setPlayerSubmittedAction(true)
          setIsWaiting(true)
        }
      }

      if (opState) {
        setEnemyActiveHands(opState.hands)
      }

      const isMyTurn = (data.currentTurnPlayerId || data.currentTurnSocketId) === myId
      setTurn(isMyTurn ? 'player' : 'enemy')

      if (data.gameState) {
        setGameState(data.gameState)
      }
    }

    // 復帰失敗 (部屋消失など)
    function onRejoinFailed({ message: msg }) {
      console.warn('❌ 復帰失敗:', msg)
      clearCurrentRoomId()
      navigate('/home', { replace: true })
    }

    // 相手の再接続中通知
    function onOpponentReconnecting({ message: msg }) {
      setIsOpponentReconnecting(true)
      setReconnectingMsg(msg || '相手が再接続中です...（最大15秒待機）')
    }

    // 相手の再接続完了通知
    function onOpponentReconnected() {
      setIsOpponentReconnecting(false)
    }

    // 希望結果受信
    function onTurnPreferenceResult({ roomId: rId, firstPlayerId, firstPlayerSocketId, reason, scores }) {
      if (rId) {
        setRoomId(rId)
        setCurrentRoomId(rId)
      }
      updateScores(scores)
      const myId = getPlayerId()
      const targetFirstId = firstPlayerId || firstPlayerSocketId
      const isMyFirst = myId === targetFirstId || socket.id === targetFirstId
      let msg = ''

      if (reason === 'preferred') {
        msg = isMyFirst ? '希望通りあなたの【先攻】に決定！' : '希望通りあなたの【後攻】に決定！'
      } else {
        msg = isMyFirst
          ? '希望が被ったため、ランダムで【先攻】になりました！'
          : '希望が被ったため、ランダムで【後攻】になりました！'
      }

      setPreferenceResultMsg(msg)
    }

    // ゲーム開始通知受信
    function onGameStart({ roomId: rId, currentTurnPlayerId, currentTurnSocketId, scores }) {
      if (rId) {
        setRoomId(rId)
        setCurrentRoomId(rId)
      }
      updateScores(scores)
      const myId = getPlayerId()
      const targetTurnId = currentTurnPlayerId || currentTurnSocketId
      const isMyTurn = myId === targetTurnId || socket.id === targetTurnId
      const turnState = isMyTurn ? 'player' : 'enemy'

      setTurn(turnState)
      setPlayerActiveHands({ left: true, right: true })
      setEnemyActiveHands({ left: true, right: true })
      setPlayerAction('none')
      setEnemyAction('none')
      setPlayerSelectedAction(null)
      setPlayerSelectedCall(null)
      setPlayerSubmittedAction(false)
      setOpponentReady(false)
      setOpponentLeft(false)
      setIsOpponentReconnecting(false)
      setRematchRequested(false)
      setOpponentRematchRequested(false)
      setCurrentCall(0)
      setWinner(null)
      setIsWaiting(false)
      setAnimPhase('none')
      setOpponentDisconnected(false)

      if (isMyTurn) {
        setMessage('自分のターン！ 予想数と指を選んで勝負！')
      } else {
        setMessage('相手のターン！ 指をセットして待ち構えろ！')
      }
      setSubMessage('')
      setGameState('playing')
    }

    // 相手の準備完了通知受信
    function onOpponentReady() {
      setOpponentReady(true)
    }

    // 相手のリマッチ希望通知受信
    function onRematchWaiting() {
      setOpponentRematchRequested(true)
    }

    // 相手の明示的退出通知受信
    function onOpponentLeft() {
      clearCurrentRoomId()
      setOpponentLeft(true)
    }

    // ターン結果受信
    function onTurnResult(data) {
      setOpponentReady(false)
      updateScores(data.scores)

      const myId = getPlayerId()
      const isAttacker = myId === data.attackerPlayerId || socket.id === data.attackerSocketId
      const myAction = isAttacker ? data.attackerAction : data.defenderAction
      const opAction = isAttacker ? data.defenderAction : data.attackerAction

      setPlayerAction(myAction)
      setEnemyAction(opAction)
      setCurrentCall(data.currentCall)
      setIsWaiting(true)

      // 演出フロー STEP 1: カットイン表示
      setAnimPhase('isse_no_de')

      // STEP 2: 1.2秒後に巨大数字表示
      const t1 = setTimeout(() => {
        setAnimPhase('call_number')

        // STEP 3: さらに1.0秒後に判定表示 & 手持ち本数更新
        const t2 = setTimeout(() => {
          setAnimPhase('show_hands')

          const myState = data.playerStates.find((p) => p.playerId === myId || p.socketId === socket.id)
          const opState = data.playerStates.find((p) => p.playerId !== myId && p.socketId !== socket.id)

          if (myState) setPlayerActiveHands(myState.hands)
          if (opState) setEnemyActiveHands(opState.hands)

          if (data.isMatch) {
            if (isAttacker) {
              setMessage('お見事！')
              setSubMessage('自分の手が1本減った！')
            } else {
              setMessage('相手の的中！')
              setSubMessage('相手の手が1本減った...')
            }

            const targetWinner = data.winnerPlayerId || data.winnerSocketId
            if (targetWinner) {
              const isWinner = myId === targetWinner || socket.id === targetWinner
              setWinner(isWinner ? 'player' : 'enemy')
              const tWin = setTimeout(() => {
                setGameState('clear')
              }, 2000)
              addTimer(tWin)
              return
            }
          } else {
            setMessage('外れ！')
            setSubMessage(`合計は ${data.actualTotalUp} 本だった！`)
          }

          // STEP 4: 勝者なしの場合は2.5秒後に次のターンへ
          const t3 = setTimeout(() => {
            const targetNextId = data.nextTurnPlayerId || data.nextTurnSocketId
            const nextTurnState = (myId === targetNextId || socket.id === targetNextId) ? 'player' : 'enemy'
            setTurn(nextTurnState)
            setAnimPhase('none')
            setPlayerSelectedAction(null)
            setPlayerSelectedCall(null)
            setPlayerSubmittedAction(false)
            setOpponentReady(false)
            setPlayerAction('none')
            setEnemyAction('none')

            if (nextTurnState === 'player') {
              setMessage('自分のターン！ 予想数と指を選んで勝負！')
            } else {
              setMessage('相手のターン！ 指をセットして待ち構えろ！')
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

    // 相手の切断受信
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

    socket.on('rejoin_success', onRejoinSuccess)
    socket.on('rejoin_failed', onRejoinFailed)
    socket.on('opponent_reconnecting', onOpponentReconnecting)
    socket.on('opponent_reconnected', onOpponentReconnected)
    socket.on('turn_preference_result', onTurnPreferenceResult)
    socket.on('game_start', onGameStart)
    socket.on('opponent_ready', onOpponentReady)
    socket.on('rematch_waiting', onRematchWaiting)
    socket.on('opponent_left', onOpponentLeft)
    socket.on('turn_result', onTurnResult)
    socket.on('opponent_disconnected', onOpponentDisconnected)

    return () => {
      clearAllTimers()
      socket.off('rejoin_success', onRejoinSuccess)
      socket.off('rejoin_failed', onRejoinFailed)
      socket.off('opponent_reconnecting', onOpponentReconnecting)
      socket.off('opponent_reconnected', onOpponentReconnected)
      socket.off('turn_preference_result', onTurnPreferenceResult)
      socket.off('game_start', onGameStart)
      socket.off('opponent_ready', onOpponentReady)
      socket.off('rematch_waiting', onRematchWaiting)
      socket.off('opponent_left', onOpponentLeft)
      socket.off('turn_result', onTurnResult)
      socket.off('opponent_disconnected', onOpponentDisconnected)
    }
  }, [navigate])

  const handleSelectPreference = (pref) => {
    if (preferenceSubmitted) return
    setTurnPreference(pref)
    setPreferenceSubmitted(true)
    socket.emit('submit_turn_preference', {
      roomId,
      playerId: getPlayerId(),
      preference: pref,
    })
  }

  // アクション選択（仮選択）
  const handleSelectAction = (action) => {
    if (isWaiting || playerSubmittedAction) return
    setPlayerSelectedAction(action)
  }

  // アクション送信（2ステップ目の決定ボタン）
  const handlePlayerSubmit = () => {
    if (playerSubmittedAction || isWaiting) return
    if (playerSelectedAction === null) return
    if (turn === 'player' && playerSelectedCall === null) return

    setPlayerSubmittedAction(true)
    setIsWaiting(true)

    socket.emit('submit_action', {
      roomId,
      playerId: getPlayerId(),
      action: playerSelectedAction,
      call: turn === 'player' ? playerSelectedCall : null,
    })
  }

  // 連戦（リマッチ）リクエスト
  const handleRequestRematch = () => {
    if (rematchRequested || opponentLeft) return
    setRematchRequested(true)
    socket.emit('request_rematch', { roomId, playerId: getPlayerId() })
  }

  const handleStartGame = () => {
    handleRequestRematch()
  }

  return {
    state: {
      gameState,
      turnPreference,
      preferenceSubmitted,
      preferenceResultMsg,
      turn,
      myScore,
      enemyScore,
      playerActiveHands,
      enemyActiveHands,
      playerAction,
      enemyAction,
      playerSelectedAction,
      playerSelectedCall,
      playerSubmittedAction,
      opponentReady,
      isOpponentReconnecting,
      reconnectingMsg,
      opponentLeft,
      rematchRequested,
      opponentRematchRequested,
      currentCall,
      message,
      subMessage,
      winner,
      isWaiting,
      animPhase,
      playerHandsCount,
      enemyHandsCount,
      totalHandsCount,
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
