function BattleArena({ state }) {
  const {
    myPlayerId,
    playerStates = [],
    currentTurnPlayerId,
    animPhase,
    currentCall,
    message,
    subMessage,
    opponentReadyMap = {},
    rankings = [],
    turnActions = {},
    disconnectedRemainingMap = {},
  } = state

  // 自分以外のプレイヤーを取得
  const opponents = playerStates.filter((p) => p.playerId !== myPlayerId)
  const myState = playerStates.find((p) => p.playerId === myPlayerId) || {
    playerId: myPlayerId,
    playerName: '自分',
    hands: { left: true, right: true },
    status: 'active',
  }

  const isMyTurn = currentTurnPlayerId === myPlayerId
  const isRevealPhase = animPhase === 'call_number' || animPhase === 'show_hands'

  // プレイヤーごとの表示バッジ・ステータス判定
  const getPlayerBadge = (pId) => {
    const rankEntry = rankings.find((r) => r.playerId === pId)
    if (rankEntry) {
      return <span className="badge-finished">👑 {rankEntry.rank}位クリア！</span>
    }
    const pState = playerStates.find((p) => p.playerId === pId)
    if (pState?.status === 'dropped') {
      return <span className="badge-dropped">切断 (脱落)</span>
    }
    const disconnectSec = disconnectedRemainingMap[pId]
    if (disconnectSec !== undefined && pState?.status === 'active') {
      return <span className="badge-reconnecting">切断中 (あと {disconnectSec} 秒)</span>
    }
    if (currentTurnPlayerId === pId) {
      return <span className="badge-parent">★ 親</span>
    }
    return null
  }

  const isReady = (pId) => {
    return opponentReadyMap[pId] || false
  }

  const myAction = turnActions[myPlayerId] ?? myState.selectedAction ?? state.playerSelectedAction

  return (
    <div className={`battle-arena layout-${opponents.length + 1}p`}>
      {/* 相手プレイヤーエリア（人数によって配置が変化） */}
      <div className="opponents-grid">
        {opponents.map((op, idx) => {
          const isOpParent = currentTurnPlayerId === op.playerId
          const isOpFinished = op.status === 'finished'
          const isOpDropped = op.status === 'dropped'
          const opAction = turnActions[op.playerId] ?? op.selectedAction
          const opLabel = op.playerName || `対戦相手 ${idx + 1}`

          return (
            <div
              key={op.playerId}
              className={`opponent-slot slot-${idx + 1} ${isOpParent ? 'is-parent-slot' : ''} ${
                isOpFinished || isOpDropped ? 'is-inactive-slot' : ''
              }`}
            >
              <div className="section-header-row">
                <span className="section-label">
                  {opLabel} ({ (op.hands.left ? 1 : 0) + (op.hands.right ? 1 : 0) }本)
                </span>
                {getPlayerBadge(op.playerId)}
                {isReady(op.playerId) && animPhase === 'none' && !isOpFinished && (
                  <div className="speech-bubble fade-in">
                    <span>準備完了！</span>
                  </div>
                )}
              </div>

              <div className="hands-row">
                {/* プレイヤーから見て左側に「相手の右手(right)」を配置 */}
                {op.hands.right && (
                  <img
                    src={`/img/enemy_right_${
                      isRevealPhase && (opAction === 'right' || opAction === 'both')
                        ? 'up'
                        : 'down'
                    }.png`}
                    className="hand-img enemy-hand"
                    alt="相手の右手"
                  />
                )}
                {/* プレイヤーから見て右側に「相手の左手(left)」を配置 */}
                {op.hands.left && (
                  <img
                    src={`/img/enemy_left_${
                      isRevealPhase && (opAction === 'left' || opAction === 'both')
                        ? 'up'
                        : 'down'
                    }.png`}
                    className="hand-img enemy-hand"
                    alt="相手の左手"
                  />
                )}
              </div>
            </div>
          )
        })}

        {/* 3人対戦時の空きスロット（田の字レイアウトのバランス用） */}
        {opponents.length === 2 && <div className="opponent-slot slot-empty" />}
      </div>

      {/* 中央演出・実況ステージ */}
      <div className="center-stage">
        {animPhase === 'none' ? (
          <div className="message-box fade-in">
            <p className="main-message"><span>{message}</span></p>
            {subMessage && <p className="sub-message"><span>{subMessage}</span></p>}
          </div>
        ) : (
          <div className="overlay-anim-container">
            {animPhase === 'isse_no_de' && (
              <div className="cutin-text font-huge bounce text-isse">
                <span>いっせーのーで！</span>
              </div>
            )}
            {animPhase === 'call_number' && (
              <div className="cutin-text call-scale">
                <span>{currentCall}</span>
              </div>
            )}
            {animPhase === 'show_hands' && (
              <div className="result-display fade-in">
                <p className="main-message font-large"><span>{message}</span></p>
                <p className="sub-message font-medium"><span>{subMessage}</span></p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 自分プレイヤーエリア（常に右下／下部に固定） */}
      <div
        className={`player-slot ${isMyTurn ? 'is-parent-slot' : ''} ${
          myState.status === 'finished' || myState.status === 'dropped' ? 'is-inactive-slot' : ''
        }`}
      >
        <div className="section-header-row">
          <span className="section-label">
            {myState.playerName ? `${myState.playerName} (あなた)` : '自分'} ({ (myState.hands.left ? 1 : 0) + (myState.hands.right ? 1 : 0) }本)
          </span>
          {getPlayerBadge(myPlayerId)}
        </div>

        <div className="hands-row">
          {myState.hands.left && (
            <img
              src={`/img/player_left_${
                isRevealPhase && (myAction === 'left' || myAction === 'both')
                  ? 'up'
                  : 'down'
              }.png`}
              className="hand-img player-hand"
              alt="自分の左手"
            />
          )}
          {myState.hands.right && (
            <img
              src={`/img/player_right_${
                isRevealPhase && (myAction === 'right' || myAction === 'both')
                  ? 'up'
                  : 'down'
              }.png`}
              className="hand-img player-hand"
              alt="自分の右手"
            />
          )}
        </div>
      </div>
    </div>
  )
}

export default BattleArena
