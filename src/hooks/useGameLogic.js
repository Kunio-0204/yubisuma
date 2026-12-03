import { useState, useRef, useEffect } from 'react'
import { getPlayerName } from '../lib/player'

const MY_PLAYER_ID = 'local_player'
const CPU_PLAYER_ID = 'cpu_opponent'

/**
 * CPUの手とコール数を決定する処理
 * （将来Socket.io等でのネットワーク通信処理に差し替え可能な独立した関数）
 */
export const processCpuTurn = (enemyActiveHands, turn, totalHandsCount) => {
  const enemyChoices = (enemyActiveHands.left && enemyActiveHands.right)
    ? ['none', 'left', 'right', 'both']
    : enemyActiveHands.left
    ? ['none', 'left']
    : enemyActiveHands.right
    ? ['none', 'right']
    : ['none']

  const randomIdx = Math.floor(Math.random() * enemyChoices.length)
  const enemyAction = enemyChoices[randomIdx]

  let enemyCall = null
  if (turn === 'enemy') {
    enemyCall = Math.floor(Math.random() * (totalHandsCount + 1))
  }

  return { enemyAction, enemyCall }
}

export const useGameLogic = () => {
  const myPlayerName = getPlayerName()

  // 画面状態: 'start' | 'playing' | 'clear'
  const [gameState, setGameState] = useState('start')

  // ターン状態: 'player' | 'enemy'
  const [turn, setTurn] = useState('player')

  // プレイヤーのアクティブな手 (左右)
  const [playerActiveHands, setPlayerActiveHands] = useState({ left: true, right: true })
  // 相手のアクティブな手 (左右)
  const [enemyActiveHands, setEnemyActiveHands] = useState({ left: true, right: true })

  // 今回の勝負で実際に表示する指の上げ方 ('none' | 'left' | 'right' | 'both')
  const [playerAction, setPlayerAction] = useState('none')
  const [enemyAction, setEnemyAction] = useState('none')

  // 現在プレイヤーが選択中のアクション (決定ボタンを押す前の仮決定状態)
  const [playerSelectedAction, setPlayerSelectedAction] = useState(null)
  // 現在プレイヤーが選択中のコール数 (決定ボタンを押す前の仮決定状態)
  const [playerSelectedCall, setPlayerSelectedCall] = useState(null)

  // 演出フェーズで使われるコール数
  const [currentCall, setCurrentCall] = useState(0)

  // メッセージ管理
  const [message, setMessage] = useState('')
  const [subMessage, setSubMessage] = useState('')

  // 勝者: 'player' | 'enemy' | null
  const [winner, setWinner] = useState(null)

  // ランキング・連戦スコア（BattleArena / ResultScreen / PlayingScreen 共通形式）
  const [rankings, setRankings] = useState([])
  const [scores, setScores] = useState({ [MY_PLAYER_ID]: 0, [CPU_PLAYER_ID]: 0 })

  // 演出中の操作ブロックフラグ
  const [isWaiting, setIsWaiting] = useState(false)

  // 演出フェーズ: 'none' | 'isse_no_de' | 'call_number' | 'show_hands'
  const [animPhase, setAnimPhase] = useState('none')

  const timerRefs = useRef([])

  const clearAllTimers = () => {
    timerRefs.current.forEach((t) => clearTimeout(t))
    timerRefs.current = []
  }

  const addTimer = (timerId) => {
    timerRefs.current.push(timerId)
  }

  useEffect(() => {
    return () => clearAllTimers()
  }, [])

  // アクティブな手の本数を計算するヘルパー
  const getHandCount = (hands) => {
    return (hands.left ? 1 : 0) + (hands.right ? 1 : 0)
  }

  const playerHandsCount = getHandCount(playerActiveHands)
  const enemyHandsCount = getHandCount(enemyActiveHands)
  const totalHandsCount = playerHandsCount + enemyHandsCount

  const currentTurnPlayerId = turn === 'player' ? MY_PLAYER_ID : CPU_PLAYER_ID

  const playerStates = [
    {
      playerId: MY_PLAYER_ID,
      playerName: myPlayerName,
      hands: playerActiveHands,
      selectedAction: playerAction,
      status: playerHandsCount === 0 ? 'finished' : 'active',
      isOnline: true,
    },
    {
      playerId: CPU_PLAYER_ID,
      playerName: 'CPU',
      hands: enemyActiveHands,
      selectedAction: enemyAction,
      status: enemyHandsCount === 0 ? 'finished' : 'active',
      isOnline: true,
    },
  ]

  const myState = playerStates[0]
  const turnActions = {
    [MY_PLAYER_ID]: playerAction,
    [CPU_PLAYER_ID]: enemyAction,
  }

  // ゲームリセット（最初から始める）
  const handleStartGame = () => {
    clearAllTimers()
    setPlayerActiveHands({ left: true, right: true })
    setEnemyActiveHands({ left: true, right: true })
    setPlayerAction('none')
    setEnemyAction('none')
    setPlayerSelectedAction(null)
    setPlayerSelectedCall(null)
    setCurrentCall(0)
    setWinner(null)
    setRankings([])
    setIsWaiting(false)
    setAnimPhase('none')

    // 先攻・後攻をランダムで決定
    const isPlayerFirst = Math.random() < 0.5
    const firstTurn = isPlayerFirst ? 'player' : 'enemy'
    setTurn(firstTurn)

    if (isPlayerFirst) {
      setMessage('自分のターン！ 予想数と指を選んで勝負！')
    } else {
      setMessage('CPU のターン！ 指をセットして待ち構えろ！')
    }
    setSubMessage('')
    setGameState('playing')
  }

  // バトルの開始・演出コントロール
  const startBattle = (pAction, pCall) => {
    if (isWaiting || gameState !== 'playing') return
    setIsWaiting(true)

    // 1 & 2. CPUのアクションおよびコール数を取得
    const { enemyAction: eAction, enemyCall: eCall } = processCpuTurn(
      enemyActiveHands,
      turn,
      totalHandsCount
    )

    // 3. 今回のコール値
    const finalCall = turn === 'player' ? pCall : eCall

    // 4. 指の立ち本数を算出
    let pCount = 0
    if (pAction === 'both') pCount = 2
    else if (pAction === 'left' || pAction === 'right') pCount = 1

    let eCount = 0
    if (eAction === 'both') eCount = 2
    else if (eAction === 'left' || eAction === 'right') eCount = 1

    const actualTotalUp = pCount + eCount
    const isMatch = finalCall === actualTotalUp

    // ステートに保存
    setPlayerAction(pAction)
    setEnemyAction(eAction)
    setCurrentCall(finalCall)

    // --- 演出フロー ---
    // STEP 1: 「いっせーのーで！」のカットイン表示 (手はdownのまま)
    setAnimPhase('isse_no_de')

    // STEP 2: 1.2秒後に予想数をドカンと巨大表示 ＆ 画像も完全に連動して指が上がる
    const t1 = setTimeout(() => {
      setAnimPhase('call_number')

      // STEP 3: さらに1.0秒後に判定結果を表示
      const t2 = setTimeout(() => {
        setAnimPhase('show_hands')

        if (isMatch) {
          // 的中！攻撃側の手を1つ減らす
          if (turn === 'player') {
            const nextActive = { ...playerActiveHands }
            if (nextActive.left) {
              nextActive.left = false
            } else if (nextActive.right) {
              nextActive.right = false
            }
            setPlayerActiveHands(nextActive)
            const nextCount = getHandCount(nextActive)

            setMessage('お見事！')
            setSubMessage('自分の手が1本減った！')

            if (nextCount === 0) {
              setWinner('player')
              setRankings([
                { playerId: MY_PLAYER_ID, playerName: myPlayerName, rank: 1, reason: 'finished' },
                { playerId: CPU_PLAYER_ID, playerName: 'CPU', rank: 2, reason: 'finished' },
              ])
              setScores((prev) => ({ ...prev, [MY_PLAYER_ID]: (prev[MY_PLAYER_ID] || 0) + 1 }))
              const tWin = setTimeout(() => {
                setGameState('clear')
              }, 2000)
              addTimer(tWin)
              return
            }
          } else {
            const nextActive = { ...enemyActiveHands }
            if (nextActive.left) {
              nextActive.left = false
            } else if (nextActive.right) {
              nextActive.right = false
            }
            setEnemyActiveHands(nextActive)
            const nextCount = getHandCount(nextActive)

            setMessage('CPU の的中！')
            setSubMessage('相手の手が1本減った…')

            if (nextCount === 0) {
              setWinner('enemy')
              setRankings([
                { playerId: CPU_PLAYER_ID, playerName: 'CPU', rank: 1, reason: 'finished' },
                { playerId: MY_PLAYER_ID, playerName: myPlayerName, rank: 2, reason: 'finished' },
              ])
              setScores((prev) => ({ ...prev, [CPU_PLAYER_ID]: (prev[CPU_PLAYER_ID] || 0) + 1 }))
              const tLose = setTimeout(() => {
                setGameState('clear')
              }, 2000)
              addTimer(tLose)
              return
            }
          }
        } else {
          setMessage('外れ！')
          setSubMessage(`合計は ${actualTotalUp} 本だった！`)
        }

        // STEP 4: 2.5秒後に次のターンへ
        const t3 = setTimeout(() => {
          const nextTurnState = turn === 'player' ? 'enemy' : 'player'
          setTurn(nextTurnState)
          setAnimPhase('none')
          setPlayerSelectedAction(null)
          setPlayerSelectedCall(null)
          setPlayerAction('none')
          setEnemyAction('none')

          if (nextTurnState === 'player') {
            setMessage('自分のターン！ 予想数と指を選んで勝負！')
          } else {
            setMessage('CPU のターン！ 指をセットして待ち構えろ！')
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

  const handleSelectAction = (action) => {
    if (isWaiting) return
    setPlayerSelectedAction(action)
  }

  const handlePlayerSubmit = () => {
    if (isWaiting || playerSelectedAction === null) return
    if (turn === 'player' && playerSelectedCall === null) return
    startBattle(playerSelectedAction, turn === 'player' ? playerSelectedCall : null)
  }

  return {
    state: {
      gameState,
      turn,
      myPlayerId: MY_PLAYER_ID,
      currentTurnPlayerId,
      playerStates,
      myState,
      totalActiveFingers: totalHandsCount,
      opponentReadyMap: {},
      turnActions,
      rankings,
      scores,
      myScore: scores[MY_PLAYER_ID] || 0,
      playerActiveHands,
      enemyActiveHands,
      playerAction,
      enemyAction,
      playerSelectedAction,
      playerSelectedCall,
      playerSubmittedAction: false,
      rematchRequested: false,
      opponentRematchRequested: false,
      opponentLeft: false,
      currentCall,
      message,
      subMessage,
      winner,
      isWaiting,
      animPhase,
      playerHandsCount,
      enemyHandsCount,
      totalHandsCount,
    },
    actions: {
      handleStartGame,
      handleSelectAction,
      setPlayerSelectedCall,
      handlePlayerSubmit,
    },
  }
}
