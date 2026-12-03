function ActionPanel({ state, actions }) {
  const {
    myPlayerId,
    currentTurnPlayerId,
    totalActiveFingers = 0,
    playerSelectedCall,
    playerSelectedAction,
    playerSubmittedAction,
    myState = { hands: { left: true, right: true }, status: 'active' },
    animPhase,
  } = state

  const {
    handleSelectAction,
    setPlayerSelectedCall,
    handlePlayerSubmit,
  } = actions

  if (animPhase !== 'none') return null

  if (myState.status !== 'active') {
    return (
      <div className="controls compact-controls fade-in">
        <div className="submitted-status compact-status">
          <span className="submitted-text">
            {myState.status === 'finished' ? '上がり済み！ 他のプレイヤーを観戦しています...' : '脱落しました。観戦中...'}
          </span>
        </div>
      </div>
    )
  }

  if (playerSubmittedAction) {
    return (
      <div className="controls compact-controls fade-in">
        <div className="submitted-status compact-status">
          <span className="pulse-dot" />
          <span className="submitted-text">セット完了！ 他のプレイヤーの決定を待っています...</span>
        </div>
      </div>
    )
  }

  const isMyTurn = currentTurnPlayerId === myPlayerId
  const hasCallSelection = playerSelectedCall !== null
  const hasActionSelection = playerSelectedAction !== null

  return (
    <div className="controls">
      {isMyTurn ? (
        <>
          <div className="control-row">
            <div className="selector-group">
              <span className="control-group-title">1. コール（予想数: 0〜{totalActiveFingers}）</span>
              <div className={`call-buttons ${hasCallSelection ? 'has-selection' : ''}`}>
                {Array.from({ length: totalActiveFingers + 1 }, (_, i) => (
                  <button
                    key={i}
                    className={`btn-call ${playerSelectedCall === i ? 'selected' : ''}`}
                    onClick={() => setPlayerSelectedCall(i)}
                  >
                    {i}
                  </button>
                ))}
              </div>
            </div>

            <div className="selector-group">
              <span className="control-group-title">2. 上げる親指</span>
              <div className={`action-buttons horizontal ${hasActionSelection ? 'has-selection' : ''}`}>
                <button
                  className={`btn btn-choice ${playerSelectedAction === 'none' ? 'active' : ''}`}
                  onClick={() => handleSelectAction('none')}
                >
                  なし (0)
                </button>
                {myState.hands.left && (
                  <button
                    className={`btn btn-choice ${playerSelectedAction === 'left' ? 'active' : ''}`}
                    onClick={() => handleSelectAction('left')}
                  >
                    左 (1)
                  </button>
                )}
                {myState.hands.right && (
                  <button
                    className={`btn btn-choice ${playerSelectedAction === 'right' ? 'active' : ''}`}
                    onClick={() => handleSelectAction('right')}
                  >
                    右 (1)
                  </button>
                )}
                {myState.hands.left && myState.hands.right && (
                  <button
                    className={`btn btn-choice ${playerSelectedAction === 'both' ? 'active' : ''}`}
                    onClick={() => handleSelectAction('both')}
                  >
                    両方 (2)
                  </button>
                )}
              </div>
            </div>
          </div>

          <button
            className="btn btn-submit"
            disabled={playerSelectedAction === null || playerSelectedCall === null}
            onClick={handlePlayerSubmit}
          >
            決定（いっせーのーで！）
          </button>
        </>
      ) : (
        <div className="selector-group full-width">
          <span className="control-group-title">親のターンです。上げる指を選び「決定」を押せ！</span>
          <div className={`action-buttons horizontal ${hasActionSelection ? 'has-selection' : ''}`}>
            <button
              className={`btn btn-choice ${playerSelectedAction === 'none' ? 'active' : ''}`}
              onClick={() => handleSelectAction('none')}
            >
              上げない (0)
            </button>
            {myState.hands.left && (
              <button
                className={`btn btn-choice ${playerSelectedAction === 'left' ? 'active' : ''}`}
                onClick={() => handleSelectAction('left')}
              >
                左親指 (1)
              </button>
            )}
            {myState.hands.right && (
              <button
                className={`btn btn-choice ${playerSelectedAction === 'right' ? 'active' : ''}`}
                onClick={() => handleSelectAction('right')}
              >
                右親指 (1)
              </button>
            )}
            {myState.hands.left && myState.hands.right && (
              <button
                className={`btn btn-choice ${playerSelectedAction === 'both' ? 'active' : ''}`}
                onClick={() => handleSelectAction('both')}
              >
                両親指 (2)
              </button>
            )}
          </div>

          <button
            className="btn btn-submit"
            disabled={playerSelectedAction === null}
            onClick={handlePlayerSubmit}
            style={{ marginTop: '8px' }}
          >
            決定（指をセット！）
          </button>
        </div>
      )}
    </div>
  )
}

export default ActionPanel
