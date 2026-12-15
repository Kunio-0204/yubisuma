import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Flag } from 'lucide-react'
import { useGameLogic } from '../hooks/useGameLogic'
import PlayingScreen from '../components/game/PlayingScreen'
import ResultScreen from '../components/game/ResultScreen'
import StartScreen from '../components/game/StartScreen'

function GamePlayScreen() {
  const navigate = useNavigate()
  const { state, actions } = useGameLogic()
  const [showSurrenderModal, setShowSurrenderModal] = useState(false)

  const handleConfirmSurrender = () => {
    setShowSurrenderModal(false)
    navigate('/home')
  }

  return (
    <div className="game-container">
      {showSurrenderModal && state.gameState === 'playing' && (
        <div
          className="disconnect-overlay surrender-confirm-overlay fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="disconnect-modal surrender-confirm-modal">
            <Flag size={36} color="#ef4444" />
            <h3><span>降参の確認</span></h3>
            <p><span>降参して試合を終了しますか？</span></p>
            <div className="surrender-modal-actions">
              <button
                type="button"
                className="btn btn-surrender-cancel"
                onClick={() => setShowSurrenderModal(false)}
              >
                キャンセル
              </button>
              <button
                type="button"
                className="btn btn-surrender-confirm"
                onClick={handleConfirmSurrender}
              >
                降参する
              </button>
            </div>
          </div>
        </div>
      )}

      {state.gameState === 'playing' && (
        <div className="match-top-bar">
          <button
            type="button"
            className="btn-surrender"
            onClick={() => setShowSurrenderModal(true)}
          >
            <Flag size={13} />
            <span>降参</span>
          </button>
        </div>
      )}

      {state.gameState === 'start' && (
        <StartScreen onStartGame={actions.handleStartGame} />
      )}

      {state.gameState === 'playing' && (
        <PlayingScreen state={state} actions={actions} />
      )}

      {state.gameState === 'clear' && (
        <ResultScreen state={state} onRestart={actions.handleStartGame} />
      )}
    </div>
  )
}

export default GamePlayScreen
