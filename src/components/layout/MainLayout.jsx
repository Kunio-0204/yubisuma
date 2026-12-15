import { Outlet, useLocation } from 'react-router-dom'
import BottomNav from './BottomNav'
import Header from './Header'

const ROUTE_TITLES = {
  '/online/mode': 'オンライン対戦',
  '/online/lobby': '対戦ロビー',
  '/play/cpu': 'CPU対戦',
  '/play/online': 'オンライン対戦',
  '/play/local': 'ローカル対戦',
}

function MainLayout() {
  const location = useLocation()
  const path = location.pathname

  const showBottomNav = path === '/home' || path === '/ranking' || path === '/mypage'
  const showBackButton = path !== '/play/online' && path !== '/play/cpu'
  const headerTitle = ROUTE_TITLES[path] || ''

  return (
    <div className="app-shell">
      {!showBottomNav && <Header title={headerTitle} showBackButton={showBackButton} />}

      <main className={`app-content ${!showBottomNav ? 'with-header' : 'with-bottom-nav'}`}>
        <Outlet />
      </main>

      {showBottomNav && <BottomNav />}
    </div>
  )
}

export default MainLayout
