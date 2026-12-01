import { useNavigate } from 'react-router-dom'
import { Bot, Globe, Gamepad2, ChevronRight } from 'lucide-react'

function HomeScreen() {
  const navigate = useNavigate()

  const modes = [
    {
      id: 'cpu',
      title: 'CPU対戦',
      desc: 'まずはコンピュータと腕試し',
      icon: Bot,
      path: '/play/cpu',
      colorClass: 'mode-card-cpu',
    },
    {
      id: 'online',
      title: 'オンライン対戦',
      desc: '離れた友達と合言葉でリアルタイム勝負',
      icon: Globe,
      path: '/online/mode',
      colorClass: 'mode-card-online',
    },
    {
      id: 'local',
      title: 'ローカル対戦',
      desc: '1台のスマホを交互に使って対戦',
      icon: Gamepad2,
      path: '/play/local',
      colorClass: 'mode-card-local',
    },
  ]

  return (
    <div className="screen home-screen">
      <div className="home-hero">
        <img
          src="/img/issenode.jpg"
          className="hero-logo"
          alt="いっせーのーで"
          onError={(e) => { e.target.style.display = 'none' }}
        />
        <h1 className="title">指スマ Game</h1>
        <p className="subtitle">〜 いっせーのーで！ 〜</p>
      </div>

      <div className="mode-list">
        {modes.map((mode) => {
          const IconComponent = mode.icon
          return (
            <div
              key={mode.id}
              className={`mode-card ${mode.colorClass}`}
              onClick={() => navigate(mode.path)}
            >
              <div className="mode-icon-wrapper">
                <IconComponent size={28} />
              </div>
              <div className="mode-info">
                <h3 className="mode-title">{mode.title}</h3>
                <p className="mode-desc">{mode.desc}</p>
              </div>
              <ChevronRight size={20} className="mode-arrow" />
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default HomeScreen
