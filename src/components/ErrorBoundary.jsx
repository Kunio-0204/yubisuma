import { Component } from 'react'
import { AlertOctagon, RotateCcw } from 'lucide-react'

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] 予期せぬエラーをキャッチしました:', error, errorInfo)
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
    window.location.href = '/home'
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="app-shell">
          <div className="app-content center-content">
            <div className="screen page-screen center-content fade-in">
              <div className="disconnect-modal" style={{ maxWidth: '380px' }}>
                <AlertOctagon size={56} color="#ef4444" />
                <h2>予期せぬエラーが発生しました</h2>
                <p>アプリケーション内で表示エラーが発生しました。</p>
                <p className="sub-text">下のボタンを押してホーム画面へお戻りください。</p>
                <button
                  className="btn btn-submit"
                  onClick={this.handleReset}
                  style={{ marginTop: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                >
                  <RotateCcw size={18} />
                  <span>ホーム画面に戻る</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}

export default ErrorBoundary
