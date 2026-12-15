const STORAGE_KEYS = {
  AUTH_TOKEN: 'yubisuma_auth_token',
  USER_ID: 'yubisuma_user_id',
  PLAYER_NAME: 'yubisuma_player_name',
  AVATAR: 'yubisuma_avatar',
  THEME_COLOR: 'yubisuma_theme_color',
  BACKGROUND_THEME: 'yubisuma_background_theme',
  SESSION_PLAYER_ID: 'yubisuma_player_id',
  CURRENT_ROOM_ID: 'yubisuma_current_room_id',
  DEBUG: 'yubisuma_debug',
}

export const getAuthToken = () => {
  return localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN) || ''
}

export const setAuthToken = (token) => {
  if (token && typeof token === 'string') {
    localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, token)
  } else {
    localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN)
  }
}

export const getUserId = () => {
  return localStorage.getItem(STORAGE_KEYS.USER_ID) || ''
}

export const setUserId = (userId) => {
  if (userId && typeof userId === 'string') {
    localStorage.setItem(STORAGE_KEYS.USER_ID, userId)
    sessionStorage.removeItem(STORAGE_KEYS.SESSION_PLAYER_ID)
  } else {
    localStorage.removeItem(STORAGE_KEYS.USER_ID)
  }
}

/**
 * オンライン対戦（Socket.io）で使用する playerId。
 * DB 登録済みの userId（localStorage）を最優先で返し、未発行の瞬間のみ一時IDへフォールバックする。
 */
export const getPlayerId = () => {
  const dbUserId = getUserId()
  if (dbUserId) {
    return dbUserId
  }

  let fallbackId = sessionStorage.getItem(STORAGE_KEYS.SESSION_PLAYER_ID)
  if (!fallbackId) {
    fallbackId = 'p_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now()
    sessionStorage.setItem(STORAGE_KEYS.SESSION_PLAYER_ID, fallbackId)
  }
  return fallbackId
}

export const getSavedPlayerNameRaw = () => {
  const saved = localStorage.getItem(STORAGE_KEYS.PLAYER_NAME)
  return saved && saved.trim() ? saved.trim() : ''
}

export const getPlayerName = () => {
  return getSavedPlayerNameRaw() || 'プレイヤー1'
}

export const setPlayerName = (name) => {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (trimmed) {
    localStorage.setItem(STORAGE_KEYS.PLAYER_NAME, trimmed)
  }
}

export const getPlayerAvatar = () => {
  return localStorage.getItem(STORAGE_KEYS.AVATAR) || 'hand_blue'
}

export const setPlayerAvatar = (avatar) => {
  if (avatar && typeof avatar === 'string') {
    localStorage.setItem(STORAGE_KEYS.AVATAR, avatar)
  }
}

export const getThemeColor = () => {
  return localStorage.getItem(STORAGE_KEYS.THEME_COLOR) || '#3b82f6'
}

export const setThemeColor = (color) => {
  if (color && typeof color === 'string') {
    localStorage.setItem(STORAGE_KEYS.THEME_COLOR, color)
  }
}

export const getBackgroundTheme = () => {
  return localStorage.getItem(STORAGE_KEYS.BACKGROUND_THEME) || 'classroom'
}

export const setBackgroundTheme = (theme) => {
  if (theme && typeof theme === 'string') {
    localStorage.setItem(STORAGE_KEYS.BACKGROUND_THEME, theme)
  }
}

export const syncUserProfileToStorage = (user) => {
  if (!user || typeof user !== 'object') return
  if (user.id) setUserId(user.id)
  if (user.name) setPlayerName(user.name)
  if (user.avatar) setPlayerAvatar(user.avatar)
  if (user.themeColor) setThemeColor(user.themeColor)
  if (user.backgroundTheme) setBackgroundTheme(user.backgroundTheme)
}

export const saveAuthSession = ({ user, authToken }) => {
  if (authToken) {
    setAuthToken(authToken)
  }
  if (user) {
    syncUserProfileToStorage(user)
  }
}

export const clearAuthSession = () => {
  localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN)
  localStorage.removeItem(STORAGE_KEYS.USER_ID)
  localStorage.removeItem(STORAGE_KEYS.PLAYER_NAME)
  localStorage.removeItem(STORAGE_KEYS.AVATAR)
  localStorage.removeItem(STORAGE_KEYS.THEME_COLOR)
  localStorage.removeItem(STORAGE_KEYS.BACKGROUND_THEME)
  sessionStorage.removeItem(STORAGE_KEYS.SESSION_PLAYER_ID)
}

export const getCurrentRoomId = () => {
  return sessionStorage.getItem(STORAGE_KEYS.CURRENT_ROOM_ID) || ''
}

export const setCurrentRoomId = (roomId) => {
  if (roomId) {
    sessionStorage.setItem(STORAGE_KEYS.CURRENT_ROOM_ID, roomId)
  } else {
    sessionStorage.removeItem(STORAGE_KEYS.CURRENT_ROOM_ID)
  }
}

export const clearCurrentRoomId = () => {
  sessionStorage.removeItem(STORAGE_KEYS.CURRENT_ROOM_ID)
}

export const syncDebugModeFromSearch = (search) => {
  const params = new URLSearchParams(search || '')
  const debugParam = params.get('debug')
  if (debugParam === '1') {
    sessionStorage.setItem(STORAGE_KEYS.DEBUG, '1')
  } else if (debugParam === '0') {
    sessionStorage.removeItem(STORAGE_KEYS.DEBUG)
  }
  return isDebugModeEnabled(search)
}

export const isDebugModeEnabled = (search) => {
  const params = new URLSearchParams(search || '')
  const debugParam = params.get('debug')
  if (debugParam === '1') return true
  if (debugParam === '0') return false
  return sessionStorage.getItem(STORAGE_KEYS.DEBUG) === '1'
}
