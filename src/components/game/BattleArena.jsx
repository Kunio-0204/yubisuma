function BattleArena({ state }) {
  const {
    turn,
    enemyActiveHands,
    enemyHandsCount,
    playerActiveHands,
    playerHandsCount,
    enemyAction,
    playerAction,
    animPhase,
    currentCall,
    message,
    subMessage,
    opponentReady,
  } = state

  return (
    <div className="battle-arena">
      {/* 相手の手エリア */}
      <div className="hand-section enemy-section">
        <div className="section-header-row">
          <span className="section-label">相手 (残り {enemyHandsCount}本)</span>
          {opponentReady && animPhase === 'none' && (
            <div className="speech-bubble fade-in">
              <span>準備完了！</span>
            </div>
          )}
        </div>
        <div className="hands-row">
          {/* プレイヤーから見て左側に「相手の右手(right)」を配置 */}
          {enemyActiveHands.right && (
            <img
              src={`/img/enemy_right_${
                (animPhase === 'call_number' || animPhase === 'show_hands') &&
                (enemyAction === 'right' || enemyAction === 'both')
                  ? 'up'
                  : 'down'
              }.png`}
              className="hand-img enemy-hand"
              alt="相手の右手"
            />
          )}
          {/* プレイヤーから見て右側に「相手の左手(left)」を配置 */}
          {enemyActiveHands.left && (
            <img
              src={`/img/enemy_left_${
                (animPhase === 'call_number' || animPhase === 'show_hands') &&
                (enemyAction === 'left' || enemyAction === 'both')
                  ? 'up'
                  : 'down'
              }.png`}
              className="hand-img enemy-hand"
              alt="相手の左手"
            />
          )}
        </div>
      </div>

      {/* 中央演出・実況エリア（特等席） */}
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

      {/* 自分の手エリア */}
      <div className="hand-section player-section">
        <div className="hands-row">
          {playerActiveHands.left && (
            <img
              src={`/img/player_left_${
                (animPhase === 'call_number' || animPhase === 'show_hands') &&
                (playerAction === 'left' || playerAction === 'both')
                  ? 'up'
                  : 'down'
              }.png`}
              className="hand-img player-hand"
              alt="自分の左手"
            />
          )}
          {playerActiveHands.right && (
            <img
              src={`/img/player_right_${
                (animPhase === 'call_number' || animPhase === 'show_hands') &&
                (playerAction === 'right' || playerAction === 'both')
                  ? 'up'
                  : 'down'
              }.png`}
              className="hand-img player-hand"
              alt="自分の右手"
            />
          )}
        </div>
        <span className="section-label">自分 (残り {playerHandsCount}本)</span>
      </div>
    </div>
  )
}

export default BattleArena
