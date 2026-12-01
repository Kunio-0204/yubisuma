import { useState, useEffect } from 'react'
import { User, Edit2, Check, Trophy, Flame, Target, Award } from 'lucide-react'

function MyPageScreen() {
  const [playerName, setPlayerName] = useState('プレイヤー1')
  const [isEditing, setIsEditing] = useState(false)
  const [tempName, setTempName] = useState('')

  useEffect(() => {
    const saved = localStorage.getItem('yubisuma_player_name')
    if (saved) setPlayerName(saved)
  }, [])

  const handleStartEdit = () => {
    setTempName(playerName)
    setIsEditing(true)
  }

  const handleSaveEdit = () => {
    if (tempName.trim()) {
      setPlayerName(tempName.trim())
      localStorage.setItem('yubisuma_player_name', tempName.trim())
    }
    setIsEditing(false)
  }

  // ダミーの戦歴データ（将来DB/LocalStorage連携可能）
  const stats = [
    { label: '通算対戦数', value: '12 回', icon: Trophy, color: '#f5a623' },
    { label: '勝利数', value: '8 勝', icon: Award, color: '#10b981' },
    { label: '勝率', value: '66.7 %', icon: Flame, color: '#ef4444' },
    { label: '指的中率', value: '45.0 %', icon: Target, color: '#3b82f6' },
  ]

  return (
    <div className="screen page-screen">
      <div className="profile-card">
        <div className="avatar-circle">
          <User size={36} />
        </div>

        <div className="profile-info">
          <span className="profile-label">プレイヤーネーム</span>
          {isEditing ? (
            <div className="name-edit-group">
              <input
                type="text"
                value={tempName}
                onChange={(e) => setTempName(e.target.value)}
                className="name-input"
                maxLength={12}
                autoFocus
              />
              <button className="btn-icon btn-save" onClick={handleSaveEdit}>
                <Check size={18} />
              </button>
            </div>
          ) : (
            <div className="name-display-group">
              <h3 className="player-name">{playerName}</h3>
              <button className="btn-icon btn-edit" onClick={handleStartEdit} title="名前を変更">
                <Edit2 size={16} />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="stats-section">
        <h3 className="section-title">戦歴データ</h3>
        <div className="stats-grid">
          {stats.map((item, idx) => {
            const IconComp = item.icon
            return (
              <div key={idx} className="stat-card">
                <div className="stat-icon" style={{ backgroundColor: `${item.color}20`, color: item.color }}>
                  <IconComp size={22} />
                </div>
                <div className="stat-details">
                  <span className="stat-value">{item.value}</span>
                  <span className="stat-label">{item.label}</span>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export default MyPageScreen
