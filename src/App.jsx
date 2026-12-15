import { useEffect, useState, useRef } from 'react'
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { socket } from './lib/socket'
import { ensureAuthenticatedSession } from './lib/api'
import {
  getPlayerId,
  getCurrentRoomId,
  setCurrentRoomId,
  clearCurrentRoomId,
  syncDebugModeFromSearch,
} from './lib/player'
import ErrorBoundary from './components/ErrorBoundary'
import MainLayout from './components/layout/MainLayout'
import HomeScreen from './pages/HomeScreen'
import RankingScreen from './pages/RankingScreen'
import OnlineModeScreen from './pages/OnlineModeScreen'
import LobbyScreen from './pages/LobbyScreen'
import GamePlayScreen from './pages/GamePlayScreen'
import OnlinePlayScreen from './pages/OnlinePlayScreen'
import LocalPlayScreen from './pages/LocalPlayScreen'
import MyPageScreen from './pages/MyPageScreen'
import { WifiOff } from 'lucide-react'
import './App.css'

function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const [isDisconnected, setIsDisconnected] = useState(!socket.connected)
  const pathnameRef = useRef(location.pathname)

  useEffect(() => {
    pathnameRef.current = location.pathname
  }, [location.pathname])

  // ?debug=1 / ?debug=0 をタブ単位で sessionStorage へ同期
  useEffect(() => {
    syncDebugModeFromSearch(location.search)
  }, [location.search])

  // アプリ起動時にゲスト自動登録または既存セッション検証を実行し、DB userId と playerId を統一
  useEffect(() => {
    let cancelled = false
    ensureAuthenticatedSession()
      .then(() => {
        if (cancelled) return
        if (pathnameRef.current !== '/play/online' && socket.connected) {
          socket.emit('check_active_room', {
            playerId: getPlayerId(),
            roomId: getCurrentRoomId() || undefined,
          })
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn('⚠️ 起動時の認証セッション初期化に失敗しました:', err?.message || err)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  // 対戦画面以外（ホーム・モード選択・ロビー等）にいるとき、進行中マッチがあれば自動で /play/online へ復帰
  useEffect(() => {
    const checkActiveRoomIfOutsidePlay = () => {
      if (pathnameRef.current === '/play/online') return
      if (!socket.connected) return
      socket.emit('check_active_room', {
        playerId: getPlayerId(),
        roomId: getCurrentRoomId() || undefined,
      })
    }

    function onConnect() {
      console.log(`🟢 サーバーに接続しました (ID: ${socket.id})`)
      setIsDisconnected(false)
      // 対戦画面では useOnlineGameLogic 側が request_room_sync で復帰するため、
      // 対戦画面以外では切断タイマーを誤解除しない読み取り専用の check_active_room のみ送る
      checkActiveRoomIfOutsidePlay()
    }

    function onDisconnect(reason) {
      console.log(`🔴 サーバーから切断されました (理由: ${reason})`)
      setIsDisconnected(true)
    }

    function onConnectError(error) {
      console.warn(`⚠️ サーバー接続エラー:`, error)
      setIsDisconnected(true)
    }

    function onActiveRoomFound(data) {
      if (!data?.roomId) return
      setCurrentRoomId(data.roomId)
      if (pathnameRef.current !== '/play/online') {
        console.log('🔄 進行中のオンライン対戦を検出しました。対戦画面へ自動復帰します:', data.roomId)
        navigate('/play/online', {
          replace: true,
          state: {
            roomId: data.roomId,
            gameState: data.gameState || data.phase || 'deciding_turn',
            players: data.players || [],
            playerStates: data.playerStates || [],
          },
        })
      }
    }

    function onActiveRoomNone() {
      // ロビー待機中や対戦中以外で残っている古いルームIDを掃除
      if (pathnameRef.current !== '/play/online' && pathnameRef.current !== '/online/lobby') {
        clearCurrentRoomId()
      }
    }

    function ensureSocketConnected() {
      if (socket.disconnected) {
        console.log('🔄 フォアグラウンド復帰を検出: ソケット再接続を試行します')
        socket.connect()
      } else {
        checkActiveRoomIfOutsidePlay()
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
    socket.on('active_room_found', onActiveRoomFound)
    socket.on('active_room_none', onActiveRoomNone)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onWindowOnline)

    return () => {
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      socket.off('connect_error', onConnectError)
      socket.off('active_room_found', onActiveRoomFound)
      socket.off('active_room_none', onActiveRoomNone)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('online', onWindowOnline)
    }
  }, [navigate])

  // ホーム・モード選択・ロビーなど対戦画面以外への遷移時にも進行中マッチを確認
  useEffect(() => {
    if (location.pathname === '/play/online') return
    if (!socket.connected) return
    socket.emit('check_active_room', {
      playerId: getPlayerId(),
      roomId: getCurrentRoomId() || undefined,
    })
  }, [location.pathname])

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
          <Route path="/ranking" element={<RankingScreen />} />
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
