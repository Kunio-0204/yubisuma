import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

function Header({ title, showBackButton = true }) {
  const navigate = useNavigate()

  return (
    <header className="app-header">
      {showBackButton ? (
        <button className="header-back-btn" onClick={() => navigate(-1)} aria-label="戻る">
          <ArrowLeft size={20} />
        </button>
      ) : (
        <div className="header-placeholder" />
      )}
      <h2 className="header-title">{title}</h2>
      <div className="header-placeholder" />
    </header>
  )
}

export default Header
