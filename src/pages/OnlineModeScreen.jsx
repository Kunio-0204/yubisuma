import { useNavigate } from 'react-router-dom'
import { Swords, Users, Settings, ChevronRight } from 'lucide-react'

function OnlineModeScreen() {
  const navigate = useNavigate()

  const onlineModes = [
    {
      id: '1v1',
      title: '1対1 (王道)',
      desc: 'タイマンで指スマのガチ勝負！',
      icon: Swords,
      badge: '人気',
    },
    {
      id: '4p',
      title: '4人対戦',
      desc: '最大4人でサバイバルマッチ！',
      icon: Users,
      badge: '準備中',
    },
    {
      id: 'custom',
      title: 'カスタム対戦',
      desc: '手の本数や特殊ルールを自由に設定',
      icon: Settings,
      badge: '準備中',
    },
  ]

  const handleSelectMode = (modeId) => {
    navigate(`/online/lobby?mode=${modeId}`)
  }

  return (
    <div className="screen page-screen">
      <div className="page-header">
        <h3>モード選択</h3>
        <p className="page-sub">対戦スタイルを選んでください</p>
      </div>

      <div className="online-mode-list">
        {onlineModes.map((m) => {
          const IconComponent = m.icon
          return (
            <div
              key={m.id}
              className="online-mode-card"
              onClick={() => handleSelectMode(m.id)}
            >
              <div className="online-mode-icon">
                <IconComponent size={24} />
              </div>
              <div className="online-mode-info">
                <div className="online-mode-top">
                  <span className="online-mode-title">{m.title}</span>
                  {m.badge && (
                    <span className={`mode-badge ${m.badge === '準備中' ? 'badge-muted' : 'badge-primary'}`}>
                      {m.badge}
                    </span>
                  )}
                </div>
                <p className="online-mode-desc">{m.desc}</p>
              </div>
              <ChevronRight size={18} className="mode-arrow" />
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default OnlineModeScreen
