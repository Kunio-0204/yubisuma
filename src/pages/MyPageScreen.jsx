import { useEffect, useState, useCallback, useRef } from 'react'
import {
  Trophy,
  Flame,
  Target,
  Award,
  TrendingUp,
  Swords,
  Save,
  Check,
  AlertCircle,
  ShieldCheck,
  KeyRound,
  LogIn,
  LogOut,
  History,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from 'lucide-react'
import {
  fetchMyProfile,
  updateMyProfile,
  linkAccount,
  loginAccount,
  logoutAndCreateNewGuest,
} from '../lib/api'
import { clearCurrentRoomId } from '../lib/player'
import {
  AVATAR_OPTIONS,
  BACKGROUND_THEME_OPTIONS,
  THEME_COLOR_OPTIONS,
  getAvatarOption,
  getMatchReasonLabel,
  getModeLabel,
} from '../lib/profileOptions'

function formatMatchDate(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `${mm}/${dd} ${hh}:${min}`
}

function MyPageScreen() {
  const [user, setUser] = useState(null)
  const [recentMatches, setRecentMatches] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // プロフィール編集フォーム状態
  const [formName, setFormName] = useState('')
  const [formAvatar, setFormAvatar] = useState('hand_blue')
  const [formThemeColor, setFormThemeColor] = useState('#3b82f6')
  const [formComment, setFormComment] = useState('')
  const [formBackgroundTheme, setFormBackgroundTheme] = useState('classroom')
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileError, setProfileError] = useState('')

  // トーストメッセージ
  const [toastMessage, setToastMessage] = useState('')
  const toastTimerRef = useRef(null)

  // アカウント連携・引き継ぎエリア
  const [accountOpen, setAccountOpen] = useState(false)
  const [accountTab, setAccountTab] = useState('link') // 'link' | 'login'
  const [linkLoginId, setLinkLoginId] = useState('')
  const [linkPassword, setLinkPassword] = useState('')
  const [linkSubmitting, setLinkSubmitting] = useState(false)
  const [linkError, setLinkError] = useState('')

  const [loginIdInput, setLoginIdInput] = useState('')
  const [loginPasswordInput, setLoginPasswordInput] = useState('')
  const [loginSubmitting, setLoginSubmitting] = useState(false)
  const [loginError, setLoginError] = useState('')

  const [showLogoutModal, setShowLogoutModal] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  const showToast = useCallback((msg) => {
    setToastMessage(msg)
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage('')
    }, 3500)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current)
      }
    }
  }, [])

  const applyProfileData = useCallback((data) => {
    const profileUser = data?.user || null
    setUser(profileUser)
    setRecentMatches(Array.isArray(data?.recentMatches) ? data.recentMatches : [])
    if (profileUser) {
      setFormName(profileUser.name || 'プレイヤー1')
      setFormAvatar(profileUser.avatar || 'hand_blue')
      setFormThemeColor(profileUser.themeColor || '#3b82f6')
      setFormComment(profileUser.comment ?? '')
      setFormBackgroundTheme(profileUser.backgroundTheme || 'classroom')
      setAccountTab(profileUser.isLinked ? 'login' : 'link')
    }
  }, [])

  const reloadProfile = useCallback(async () => {
    try {
      const data = await fetchMyProfile()
      applyProfileData(data)
      setLoadError('')
    } catch (err) {
      setLoadError(err?.message || 'プロフィールの読み込みに失敗しました。')
    } finally {
      setLoading(false)
    }
  }, [applyProfileData])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const data = await fetchMyProfile()
        if (!active) return
        applyProfileData(data)
        setLoadError('')
      } catch (err) {
        if (!active) return
        setLoadError(err?.message || 'プロフィールの読み込みに失敗しました。')
      } finally {
        if (active) setLoading(false)
      }
    })()

    return () => {
      active = false
    }
  }, [applyProfileData])

  const handleRetryLoad = () => {
    setLoading(true)
    setLoadError('')
    reloadProfile()
  }

  const handleSaveProfile = async (e) => {
    e.preventDefault()
    setProfileError('')

    const trimmedName = formName.trim()
    if (trimmedName.length < 1 || trimmedName.length > 12) {
      setProfileError('名前は1〜12文字（空白のみ不可）で入力してください。')
      return
    }
    if (formComment.trim().length > 40) {
      setProfileError('ひとことは40文字以内で入力してください。')
      return
    }

    setSavingProfile(true)
    try {
      const res = await updateMyProfile({
        name: trimmedName,
        avatar: formAvatar,
        themeColor: formThemeColor,
        comment: formComment.trim(),
        backgroundTheme: formBackgroundTheme,
      })
      if (res?.user) {
        setUser(res.user)
        setFormName(res.user.name)
        setFormComment(res.user.comment ?? '')
      }
      showToast('プロフィールを保存しました！')
    } catch (err) {
      setProfileError(err?.message || 'プロフィールの保存に失敗しました。')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleLinkSubmit = async (e) => {
    e.preventDefault()
    setLinkError('')

    const trimmedId = linkLoginId.trim()
    if (!/^[a-zA-Z0-9_]{4,20}$/.test(trimmedId)) {
      setLinkError('ログインIDは4〜20文字の半角英数字とアンダースコア(_)で入力してください。')
      return
    }
    if (linkPassword.length < 6 || linkPassword.length > 64) {
      setLinkError('パスワードは6〜64文字で入力してください。')
      return
    }

    setLinkSubmitting(true)
    try {
      const res = await linkAccount({ loginId: trimmedId, password: linkPassword })
      if (res?.user) {
        setUser(res.user)
        setAccountTab('login')
      }
      setLinkLoginId('')
      setLinkPassword('')
      showToast('ID・パスワードを連携しました！戦績と履歴が保護されました。')
    } catch (err) {
      setLinkError(err?.message || 'アカウント連携に失敗しました。')
    } finally {
      setLinkSubmitting(false)
    }
  }

  const handleLoginSubmit = async (e) => {
    e.preventDefault()
    setLoginError('')

    if (!loginIdInput.trim() || !loginPasswordInput) {
      setLoginError('ログインIDとパスワードを入力してください。')
      return
    }

    setLoginSubmitting(true)
    try {
      await loginAccount({
        loginId: loginIdInput.trim(),
        password: loginPasswordInput,
      })
      clearCurrentRoomId()
      setLoginIdInput('')
      setLoginPasswordInput('')
      setLoading(true)
      await reloadProfile()
      showToast('アカウントを切り替えました！')
    } catch (err) {
      setLoginError(err?.message || 'ログインに失敗しました。')
    } finally {
      setLoginSubmitting(false)
    }
  }

  const handleConfirmLogout = async () => {
    setLoggingOut(true)
    try {
      await logoutAndCreateNewGuest()
      clearCurrentRoomId()
      setShowLogoutModal(false)
      setAccountOpen(false)
      setLoading(true)
      await reloadProfile()
      showToast('新しいゲストアカウントを作成しました。')
    } catch (err) {
      setShowLogoutModal(false)
      setLoadError(err?.message || 'ログアウト処理に失敗しました。')
    } finally {
      setLoggingOut(false)
    }
  }

  if (loading && !user) {
    return (
      <div className="screen page-screen mypage-screen">
        <div className="mypage-loading-box">プロフィールを読み込んでいます...</div>
      </div>
    )
  }

  if (loadError && !user) {
    return (
      <div className="screen page-screen mypage-screen">
        <div className="error-alert">
          <AlertCircle size={18} />
          <span className="error-alert-text">{loadError}</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleRetryLoad}>
          <RefreshCw size={16} />
          <span>再読み込み</span>
        </button>
      </div>
    )
  }

  const previewAvatar = getAvatarOption(formAvatar)

  const statsCards = [
    {
      label: 'レーティング',
      value: `${user?.rating ?? 1000}`,
      icon: TrendingUp,
      color: '#3b82f6',
    },
    {
      label: '総試合数',
      value: `${user?.totalMatches ?? 0} 戦`,
      icon: Swords,
      color: '#f5a623',
    },
    {
      label: '勝利数',
      value: `${user?.wins ?? 0} 勝`,
      icon: Trophy,
      color: '#10b981',
    },
    {
      label: '勝率',
      value: `${user?.winRate ?? 0} %`,
      icon: Award,
      color: '#a855f7',
    },
    {
      label: '連勝（現在 / 最大）',
      value: `${user?.currentStreak ?? 0} / ${user?.bestStreak ?? 0}`,
      icon: Flame,
      color: '#ef4444',
    },
    {
      label: 'コール的中率',
      value: `${user?.callAccuracy ?? 0} %`,
      sub: `${user?.hitCalls ?? 0}/${user?.totalCalls ?? 0}`,
      icon: Target,
      color: '#06b6d4',
    },
  ]

  return (
    <div className="screen page-screen mypage-screen">
      {/* 成功トースト */}
      {toastMessage && (
        <div className="mypage-toast fade-in" role="status">
          <Check size={16} />
          <span>{toastMessage}</span>
        </div>
      )}

      {loadError && (
        <div className="error-alert">
          <AlertCircle size={18} />
          <span className="error-alert-text">{loadError}</span>
        </div>
      )}

      {/* 1. プロフィールプレビュー＆編集エリア */}
      <section className="mypage-section">
        <div
          className="profile-card profile-preview-card"
          style={{ borderColor: `${formThemeColor}66` }}
        >
          <div
            className="avatar-circle avatar-preview-circle"
            style={{
              background: previewAvatar.bg,
              boxShadow: `0 0 0 3px ${formThemeColor}, 0 6px 16px ${formThemeColor}55`,
            }}
          >
            <span className="avatar-emoji-lg">{previewAvatar.emoji}</span>
          </div>

          <div className="profile-info">
            <div className="profile-name-row">
              <h3 className="player-name">{formName.trim() || 'プレイヤー1'}</h3>
              <span className={`account-status-pill ${user?.isLinked ? 'linked' : 'guest'}`}>
                {user?.isLinked ? '連携済み' : 'ゲスト'}
              </span>
            </div>
            <p className="profile-comment-preview">
              {formComment.trim() || 'ひとこと未設定'}
            </p>
          </div>
        </div>

        <form className="profile-edit-form" onSubmit={handleSaveProfile}>
          {/* 名前 */}
          <div className="form-field">
            <div className="form-field-header">
              <label htmlFor="profile-name-input" className="form-label">
                プレイヤー名
              </label>
              <span className="char-counter">{formName.trim().length}/12</span>
            </div>
            <input
              id="profile-name-input"
              type="text"
              className="mypage-text-input"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              maxLength={12}
              placeholder="1〜12文字で入力"
              required
            />
          </div>

          {/* アバター選択 */}
          <div className="form-field">
            <span className="form-label">アバターアイコン</span>
            <div className="avatar-picker-grid">
              {AVATAR_OPTIONS.map((opt) => {
                const selected = formAvatar === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`avatar-option-btn ${selected ? 'selected' : ''}`}
                    onClick={() => setFormAvatar(opt.id)}
                    aria-pressed={selected}
                  >
                    <span
                      className="avatar-option-circle"
                      style={{ background: opt.bg }}
                    >
                      {opt.emoji}
                    </span>
                    <span className="avatar-option-label">{opt.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* テーマカラー選択 */}
          <div className="form-field">
            <span className="form-label">マイカラー</span>
            <div className="color-palette-grid">
              {THEME_COLOR_OPTIONS.map((col) => {
                const selected = formThemeColor.toLowerCase() === col.hex.toLowerCase()
                return (
                  <button
                    key={col.hex}
                    type="button"
                    className={`color-swatch-btn ${selected ? 'selected' : ''}`}
                    style={{ backgroundColor: col.hex }}
                    onClick={() => setFormThemeColor(col.hex)}
                    aria-label={col.label}
                    aria-pressed={selected}
                    title={col.label}
                  >
                    {selected && <Check size={16} color="#ffffff" />}
                  </button>
                )
              })}
            </div>
          </div>

          {/* ひとことコメント */}
          <div className="form-field">
            <div className="form-field-header">
              <label htmlFor="profile-comment-input" className="form-label">
                ひとことコメント
              </label>
              <span className="char-counter">{formComment.length}/40</span>
            </div>
            <input
              id="profile-comment-input"
              type="text"
              className="mypage-text-input"
              value={formComment}
              onChange={(e) => setFormComment(e.target.value)}
              maxLength={40}
              placeholder="よろしくお願いします！"
            />
          </div>

          {/* ステージ背景設定 */}
          <div className="form-field">
            <span className="form-label">ステージ背景設定</span>
            <div className="bg-theme-grid">
              {BACKGROUND_THEME_OPTIONS.map((theme) => {
                const selected = formBackgroundTheme === theme.id
                return (
                  <button
                    key={theme.id}
                    type="button"
                    className={`bg-theme-card ${selected ? 'selected' : ''}`}
                    onClick={() => setFormBackgroundTheme(theme.id)}
                    aria-pressed={selected}
                  >
                    <span className="bg-theme-emoji">{theme.emoji}</span>
                    <span className="bg-theme-label">{theme.label}</span>
                    <span className="bg-theme-desc">{theme.desc}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {profileError && (
            <div className="error-alert">
              <AlertCircle size={16} />
              <span className="error-alert-text">{profileError}</span>
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary mypage-save-btn"
            disabled={savingProfile}
          >
            <Save size={17} />
            <span>{savingProfile ? '保存中...' : '保存する'}</span>
          </button>
        </form>
      </section>

      {/* 2. 戦績サマリー（ランダムマッチ） */}
      <section className="stats-section">
        <div className="section-title-group">
          <h3 className="section-title">戦績サマリー（ランダムマッチ）</h3>
          <p className="section-sub-note">
            ※ランダムマッチ（1v1 / 4人戦）のみ集計対象です（プライベート戦・CPU戦は対象外）
          </p>
        </div>

        <div className="stats-grid">
          {statsCards.map((item) => {
            const IconComp = item.icon
            return (
              <div key={item.label} className="stat-card">
                <div
                  className="stat-icon"
                  style={{ backgroundColor: `${item.color}20`, color: item.color }}
                >
                  <IconComp size={20} />
                </div>
                <div className="stat-details">
                  <span className="stat-value">{item.value}</span>
                  <span className="stat-label">
                    {item.label}
                    {item.sub ? ` (${item.sub})` : ''}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* 3. 直近の対戦履歴（最新20件） */}
      <section className="mypage-section">
        <div className="section-title-group">
          <h3 className="section-title">
            <History size={16} className="section-inline-icon" />
            直近の対戦履歴（最新20件）
          </h3>
        </div>

        {recentMatches.length === 0 ? (
          <div className="history-empty-box">
            まだ対戦履歴がありません。オンライン対戦をプレイするとここに記録されます。
          </div>
        ) : (
          <div className="history-list">
            {recentMatches.map((match) => {
              const opponents = (match.participants || []).filter((p) => !p.isMe)
              const isPrivate = match.mode === 'private'
              return (
                <div key={match.matchId} className="history-item">
                  <div className="history-item-top">
                    <div className="history-badges">
                      <span className={`history-mode-badge mode-${match.mode}`}>
                        {getModeLabel(match.mode)}
                      </span>
                      {isPrivate && (
                        <span className="history-unranked-badge">ランク対象外</span>
                      )}
                    </div>
                    <span className="history-date">{formatMatchDate(match.finishedAt)}</span>
                  </div>

                  <div className="history-item-main">
                    <div className="history-rank-group">
                      <span
                        className={`history-rank-pill ${
                          match.myRank === 1 ? 'rank-first' : ''
                        }`}
                      >
                        {match.myRank}位
                      </span>
                      <span className="history-reason-text">
                        {getMatchReasonLabel(match.myReason)}
                      </span>
                    </div>
                    <span className="history-calls-text">
                      的中 {match.myCallsHit}/{match.myCallsMade}
                    </span>
                  </div>

                  <div className="history-opponents">
                    vs{' '}
                    {opponents.length > 0
                      ? opponents.map((o) => o.name).join(' / ')
                      : '対戦相手'}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* 4. データ引き継ぎ・アカウント連携エリア */}
      <section className="account-card">
        <button
          type="button"
          className="account-card-toggle"
          onClick={() => setAccountOpen((prev) => !prev)}
          aria-expanded={accountOpen}
        >
          <div className="account-toggle-left">
            <ShieldCheck size={20} className={user?.isLinked ? 'icon-linked' : 'icon-guest'} />
            <div className="account-toggle-texts">
              <span className="account-toggle-title">データ引き継ぎ・アカウント連携</span>
              <span className="account-toggle-sub">
                {user?.isLinked
                  ? `連携済み（ログインID：${user.loginId}）`
                  : 'ゲスト状態（ID未設定）'}
              </span>
            </div>
          </div>
          {accountOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </button>

        {accountOpen && (
          <div className="account-card-body">
            {!user?.isLinked ? (
              <>
                <p className="account-desc-text">
                  ID・パスワードを設定すると、別のスマホやPCでも現在の戦績・プロフィールをそのまま引き継げます。
                </p>

                <div className="account-mode-tabs">
                  <button
                    type="button"
                    className={`account-mode-tab ${accountTab === 'link' ? 'active' : ''}`}
                    onClick={() => {
                      setAccountTab('link')
                      setLinkError('')
                    }}
                  >
                    <KeyRound size={15} />
                    <span>IDを設定して守る</span>
                  </button>
                  <button
                    type="button"
                    className={`account-mode-tab ${accountTab === 'login' ? 'active' : ''}`}
                    onClick={() => {
                      setAccountTab('login')
                      setLoginError('')
                    }}
                  >
                    <LogIn size={15} />
                    <span>別端末から引き継ぐ</span>
                  </button>
                </div>

                {accountTab === 'link' ? (
                  <form className="account-form" onSubmit={handleLinkSubmit}>
                    <div className="form-field">
                      <label htmlFor="link-login-id" className="form-label">
                        ログインID（半角英数字・_ / 4〜20文字）
                      </label>
                      <input
                        id="link-login-id"
                        type="text"
                        className="mypage-text-input"
                        value={linkLoginId}
                        onChange={(e) => setLinkLoginId(e.target.value)}
                        placeholder="例: yubisuma_taro"
                        autoComplete="username"
                        maxLength={20}
                        required
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="link-password" className="form-label">
                        パスワード（6文字以上）
                      </label>
                      <input
                        id="link-password"
                        type="password"
                        className="mypage-text-input"
                        value={linkPassword}
                        onChange={(e) => setLinkPassword(e.target.value)}
                        placeholder="6〜64文字で設定"
                        autoComplete="new-password"
                        minLength={6}
                        maxLength={64}
                        required
                      />
                    </div>

                    {linkError && (
                      <div className="error-alert">
                        <AlertCircle size={16} />
                        <span className="error-alert-text">{linkError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      className="btn btn-primary account-submit-btn"
                      disabled={linkSubmitting}
                    >
                      <KeyRound size={16} />
                      <span>{linkSubmitting ? '連携中...' : 'ID・パスワードを設定する'}</span>
                    </button>
                  </form>
                ) : (
                  <form className="account-form" onSubmit={handleLoginSubmit}>
                    <div className="form-field">
                      <label htmlFor="guest-login-id" className="form-label">
                        ログインID
                      </label>
                      <input
                        id="guest-login-id"
                        type="text"
                        className="mypage-text-input"
                        value={loginIdInput}
                        onChange={(e) => setLoginIdInput(e.target.value)}
                        placeholder="設定済みのログインID"
                        autoComplete="username"
                        required
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="guest-login-password" className="form-label">
                        パスワード
                      </label>
                      <input
                        id="guest-login-password"
                        type="password"
                        className="mypage-text-input"
                        value={loginPasswordInput}
                        onChange={(e) => setLoginPasswordInput(e.target.value)}
                        placeholder="パスワードを入力"
                        autoComplete="current-password"
                        required
                      />
                    </div>

                    {loginError && (
                      <div className="error-alert">
                        <AlertCircle size={16} />
                        <span className="error-alert-text">{loginError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      className="btn btn-primary account-submit-btn"
                      disabled={loginSubmitting}
                    >
                      <LogIn size={16} />
                      <span>{loginSubmitting ? 'ログイン中...' : 'このアカウントを引き継ぐ'}</span>
                    </button>
                  </form>
                )}
              </>
            ) : (
              <>
                <div className="linked-status-box">
                  <ShieldCheck size={18} />
                  <span>
                    連携済み（ログインID：<strong>{user.loginId}</strong>）
                  </span>
                </div>

                <form className="account-form" onSubmit={handleLoginSubmit}>
                  <span className="account-sub-heading">別アカウントへログイン切替</span>
                  <div className="form-field">
                    <label htmlFor="switch-login-id" className="form-label">
                      ログインID
                    </label>
                    <input
                      id="switch-login-id"
                      type="text"
                      className="mypage-text-input"
                      value={loginIdInput}
                      onChange={(e) => setLoginIdInput(e.target.value)}
                      placeholder="切り替え先のログインID"
                      autoComplete="username"
                      required
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="switch-login-password" className="form-label">
                      パスワード
                    </label>
                    <input
                      id="switch-login-password"
                      type="password"
                      className="mypage-text-input"
                      value={loginPasswordInput}
                      onChange={(e) => setLoginPasswordInput(e.target.value)}
                      placeholder="パスワード"
                      autoComplete="current-password"
                      required
                    />
                  </div>

                  {loginError && (
                    <div className="error-alert">
                      <AlertCircle size={16} />
                      <span className="error-alert-text">{loginError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="btn btn-primary account-submit-btn"
                    disabled={loginSubmitting}
                  >
                    <LogIn size={16} />
                    <span>{loginSubmitting ? '切り替え中...' : '別アカウントへ切り替える'}</span>
                  </button>
                </form>

                <div className="logout-divider" />

                <button
                  type="button"
                  className="btn-logout-guest"
                  onClick={() => setShowLogoutModal(true)}
                >
                  <LogOut size={16} />
                  <span>ログアウトして新しいゲストで始める</span>
                </button>
              </>
            )}
          </div>
        )}
      </section>

      {/* ログアウト確認モーダル */}
      {showLogoutModal && (
        <div className="disconnect-overlay surrender-confirm-overlay fade-in">
          <div className="disconnect-modal surrender-confirm-modal">
            <h3>ログアウトしますか？</h3>
            <p>現在のアカウントからログアウトし、新しいゲストアカウントで開始します。</p>
            <p className="sub-text">
              連携済みのログインID・パスワードを使えば、いつでも元のデータに戻れます。
            </p>
            <div className="surrender-modal-actions">
              <button
                type="button"
                className="btn-surrender-cancel"
                onClick={() => setShowLogoutModal(false)}
                disabled={loggingOut}
              >
                キャンセル
              </button>
              <button
                type="button"
                className="btn-surrender-confirm"
                onClick={handleConfirmLogout}
                disabled={loggingOut}
              >
                {loggingOut ? '処理中...' : 'ログアウトする'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default MyPageScreen
