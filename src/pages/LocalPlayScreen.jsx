import { Gamepad2 } from 'lucide-react'

function LocalPlayScreen() {
  return (
    <div className="screen page-screen center-content">
      <div className="coming-soon-box">
        <Gamepad2 size={64} className="coming-icon" />
        <h2>ローカル対戦（1台対戦）</h2>
        <span className="coming-badge">COMING SOON</span>
        <p className="coming-desc">
          1台のスマホを交互に操作して遊ぶローカル対戦モードは、今後のアップデートで公開予定です！
        </p>
      </div>
    </div>
  )
}

export default LocalPlayScreen
