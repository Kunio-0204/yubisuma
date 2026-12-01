import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

function Header({ title }) {
  const navigate = useNavigate()

  return (
    <header className="app-header">
      <button className="header-back-btn" onClick={() => navigate(-1)} aria-label="戻る">
        <ArrowLeft size={20} />
      </button>
      <h2 className="header-title">{title}</h2>
      <div className="header-placeholder" />
    </header>
  )
}

export default Header
