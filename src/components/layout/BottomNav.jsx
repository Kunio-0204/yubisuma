import { NavLink } from 'react-router-dom'
import { Home, Trophy, User } from 'lucide-react'

const NAV_ITEMS = [
  { path: '/home', label: 'ホーム', icon: Home },
  { path: '/ranking', label: 'ランキング', icon: Trophy },
  { path: '/mypage', label: 'マイページ', icon: User },
]

function BottomNav() {
  return (
    <nav className="bottom-nav">
      {NAV_ITEMS.map((item) => {
        const IconComponent = item.icon
        return (
          <NavLink
            key={item.path}
            to={item.path}
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <IconComponent size={22} className="nav-icon" />
            <span className="nav-label">{item.label}</span>
          </NavLink>
        )
      })}
    </nav>
  )
}

export default BottomNav
