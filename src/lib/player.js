export const getPlayerId = () => {
  let playerId = sessionStorage.getItem('yubisuma_player_id')
  if (!playerId) {
    playerId = 'p_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now()
    sessionStorage.setItem('yubisuma_player_id', playerId)
  }
  return playerId
}

export const getPlayerName = () => {
  const saved = localStorage.getItem('yubisuma_player_name')
  if (saved && saved.trim()) {
    return saved.trim()
  }
  return 'プレイヤー1'
}

export const setPlayerName = (name) => {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (trimmed) {
    localStorage.setItem('yubisuma_player_name', trimmed)
  }
}

export const getCurrentRoomId = () => {
  return sessionStorage.getItem('yubisuma_current_room_id') || ''
}

export const setCurrentRoomId = (roomId) => {
  if (roomId) {
    sessionStorage.setItem('yubisuma_current_room_id', roomId)
  } else {
    sessionStorage.removeItem('yubisuma_current_room_id')
  }
}

export const clearCurrentRoomId = () => {
  sessionStorage.removeItem('yubisuma_current_room_id')
}

export const syncDebugModeFromSearch = (search) => {
  const params = new URLSearchParams(search || '')
  const debugParam = params.get('debug')
  if (debugParam === '1') {
    sessionStorage.setItem('yubisuma_debug', '1')
  } else if (debugParam === '0') {
    sessionStorage.removeItem('yubisuma_debug')
  }
  return isDebugModeEnabled(search)
}

export const isDebugModeEnabled = (search) => {
  const params = new URLSearchParams(search || '')
  const debugParam = params.get('debug')
  if (debugParam === '1') return true
  if (debugParam === '0') return false
  return sessionStorage.getItem('yubisuma_debug') === '1'
}
