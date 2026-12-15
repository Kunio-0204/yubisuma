import { useEffect, useState } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { socket } from './lib/socket'
import { getPlayerId, getPlayerName, getCurrentRoomId } from './lib/player'
import ErrorBoundary from './components/ErrorBoundary'
import MainLayout from './components/layout/MainLayout'
import HomeScreen from './pages/HomeScreen'
import OnlineModeScreen from './pages/OnlineModeScreen'
import LobbyScreen from './pages/LobbyScreen'
import GamePlayScreen from './pages/GamePlayScreen'
import OnlinePlayScreen from './pages/OnlinePlayScreen'
import LocalPlayScreen from './pages/LocalPlayScreen'
import MyPageScreen from './pages/MyPageScreen'
import { WifiOff } from 'lucide-react'
import './App.css'

function App() {
  const [isDisconnected, setIsDisconnected] = useState(!socket.connected)

  useEffect(() => {
    function onConnect() {
      console.log(`🟢 サーバーに接続しました (ID: ${socket.id})`)
      setIsDisconnected(false)

      const savedRoomId = getCurrentRoomId()
      if (savedRoomId) {
        console.log('🔄 自動再接続検出: rejoin_room を試行します [', savedRoomId, ']')
        socket.emit('rejoin_room', {
          roomId: savedRoomId,
          playerId: getPlayerId(),
          playerName: getPlayerName(),
        })
      }
    }

    function onDisconnect(reason) {
      console.log(`🔴 サーバーから切断されました (理由: ${reason})`)
      setIsDisconnected(true)
    }

    function onConnectError(error) {
      console.warn(`⚠️ サーバー接続エラー:`, error)
      setIsDisconnected(true)
    }

    function ensureSocketConnected() {
      if (socket.disconnected) {
        console.log('🔄 フォアグラウンド復帰を検出: ソケット再接続を試行します')
        socket.connect()
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') {
        ensureSocketConnected()
      }
    }

    function onPageShow() {
      ensureSocketConnected()
    }

    function onWindowOnline() {
      ensureSocketConnected()
    }

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    socket.on('connect_error', onConnectError)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onWindowOnline)

    return () => {
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      socket.off('connect_error', onConnectError)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('online', onWindowOnline)
    }
  }, [])

  return (
    <ErrorBoundary>
      {isDisconnected && (
        <div className="global-network-banner fade-in">
          <WifiOff size={16} />
          <span>サーバーとの接続が切れました。再接続中...</span>
        </div>
      )}

      <Routes>
        <Route element={<MainLayout />}>
          <Route path="/" element={<Navigate to="/home" replace />} />
          <Route path="/home" element={<HomeScreen />} />
          <Route path="/online/mode" element={<OnlineModeScreen />} />
          <Route path="/online/lobby" element={<LobbyScreen />} />
          <Route path="/play/cpu" element={<GamePlayScreen />} />
          <Route path="/play/online" element={<OnlinePlayScreen />} />
          <Route path="/play/local" element={<LocalPlayScreen />} />
          <Route path="/mypage" element={<MyPageScreen />} />
          <Route path="*" element={<Navigate to="/home" replace />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  )
}

export default App
