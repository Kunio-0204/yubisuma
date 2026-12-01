import { useGameLogic } from '../hooks/useGameLogic'
import PlayingScreen from '../components/game/PlayingScreen'
import ResultScreen from '../components/game/ResultScreen'
import StartScreen from '../components/game/StartScreen'

function GamePlayScreen() {
  const { state, actions } = useGameLogic()

  return (
    <div className="game-container">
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
