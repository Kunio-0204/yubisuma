import { useState } from 'react'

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

  // 演出中の操作ブロックフラグ
  const [isWaiting, setIsWaiting] = useState(false)

  // 演出フェーズ: 'none' | 'isse_no_de' | 'call_number' | 'show_hands'
  const [animPhase, setAnimPhase] = useState('none')

  // アクティブな手の本数を計算するヘルパー
  const getHandCount = (hands) => {
    return (hands.left ? 1 : 0) + (hands.right ? 1 : 0)
  }

  const playerHandsCount = getHandCount(playerActiveHands)
  const enemyHandsCount = getHandCount(enemyActiveHands)
  const totalHandsCount = playerHandsCount + enemyHandsCount

  // ゲームリセット（最初から始める）
  const handleStartGame = () => {
    setPlayerActiveHands({ left: true, right: true })
    setEnemyActiveHands({ left: true, right: true })
    setPlayerAction('none')
    setEnemyAction('none')
    setPlayerSelectedAction(null)
    setPlayerSelectedCall(null)
    setCurrentCall(0)
    setWinner(null)
    setIsWaiting(false)
    setAnimPhase('none')

    // 先攻・後攻をランダムで決定
    const isPlayerFirst = Math.random() < 0.5
    const firstTurn = isPlayerFirst ? 'player' : 'enemy'
    setTurn(firstTurn)

    if (isPlayerFirst) {
      setMessage('自分のターン！ 予想数と指を選んで勝負！')
    } else {
      setMessage('相手のターン！ 指をセットして待ち構えろ！')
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
    setTimeout(() => {
      setAnimPhase('call_number')

      // STEP 3: さらに1.0秒後に判定結果を表示
      setTimeout(() => {
        setAnimPhase('show_hands')

        if (isMatch) {
          // 的中！対象の手を1つ減らす
          if (turn === 'player') {
            let nextActive = { ...playerActiveHands }
            // プレイヤー視点で左側（左親指）から消していく
            if (nextActive.left) {
              nextActive.left = false
            } else if (nextActive.right) {
              nextActive.right = false
            }
            setPlayerActiveHands(nextActive)
            const nextCount = getHandCount(nextActive)

            setMessage('お見事！')
            setSubMessage('相手の手が1本減った！')

            if (nextCount === 0) {
              setWinner('player')
              setTimeout(() => {
                setGameState('clear')
              }, 2000)
              return
            }
          } else {
            let nextActive = { ...enemyActiveHands }
            // 左画面にある手（left）から優先的に消す
            if (nextActive.left) {
              nextActive.left = false
            } else if (nextActive.right) {
              nextActive.right = false
            }
            setEnemyActiveHands(nextActive)
            const nextCount = getHandCount(nextActive)

            setMessage('相手の的中！')
            setSubMessage('自分の手が1本減った...')

            if (nextCount === 0) {
              setWinner('enemy')
              setTimeout(() => {
                setGameState('clear')
              }, 2000)
              return
            }
          }
        } else {
          setMessage('外れ！')
          setSubMessage(`合計は ${actualTotalUp} 本だった！`)
        }

        // STEP 4: 2.5秒後に次のターンへ
        setTimeout(() => {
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
            setMessage('相手のターン！ 指をセットして待ち構えろ！')
          }
          setSubMessage('')
          setIsWaiting(false)
        }, 2500)

      }, 1000)

    }, 1200)
  }

  const handleSelectAction = (action) => {
    if (isWaiting) return
    if (turn === 'player') {
      setPlayerSelectedAction(action)
    } else {
      startBattle(action, null)
    }
  }

  const handlePlayerSubmit = () => {
    if (playerSelectedAction === null || playerSelectedCall === null) return
    startBattle(playerSelectedAction, playerSelectedCall)
  }

  return {
    state: {
      gameState,
      turn,
      playerActiveHands,
      enemyActiveHands,
      playerAction,
      enemyAction,
      playerSelectedAction,
      playerSelectedCall,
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
