import 'dotenv/config'
import express, { Request, Response } from 'express'
import http from 'http'
import { Server, Socket } from 'socket.io'
import cors from 'cors'
import helmet from 'helmet'
import authRouter from './routes/auth.js'
import profileRouter from './routes/profile.js'
import rankingsRouter from './routes/rankings.js'
import { DEFAULT_AVATAR, DEFAULT_THEME_COLOR, DEFAULT_TITLE } from './lib/constants.js'
import {
  fetchPlayerProfilePreview,
  saveMatchResultToDb,
  type MatchParticipantResult,
} from './lib/matchPersistence.js'

const app = express()
const PORT = process.env.PORT || 3001

// 環境変数 CLIENT_URL または CLIENT_ORIGIN (カンマ区切りで複数記述可能)
const rawClientUrls =
  process.env.CLIENT_URL || process.env.CLIENT_ORIGIN || 'http://localhost:5173,http://localhost:3000'
const allowedOrigins = rawClientUrls
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean)

const isOriginAllowed = (origin: string | undefined): boolean => {
  if (!origin) return true
  if (allowedOrigins.includes('*')) return true
  return allowedOrigins.includes(origin)
}

// 1. セキュリティ対策 (Helmet)
app.use(helmet())

// 2. CORS設定 (Express HTTPリクエスト)
app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true)
      } else {
        console.warn(`[CORS Blocked] Origin: ${origin}`)
        callback(null, false)
      }
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
)

// Bodyパーサー設定
app.use(express.json())

// REST API ルーター登録
app.use('/api/auth', authRouter)
app.use('/api/profile', profileRouter)
app.use('/api/rankings', rankingsRouter)

// ヘルスチェック用APIエンドポイント
app.get(['/', '/health', '/api/health'], (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'Yubisuma Online Backend (2-4P & Random Match)',
  })
})

// 3. HTTPサーバー & Socket.ioサーバーの作成
const server = http.createServer(app)

const io = new Server(server, {
  pingInterval: 10000,
  pingTimeout: 20000,
  cors: {
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true)
      } else {
        console.warn(`[Socket.io CORS Blocked] Origin: ${origin}`)
        callback(null, false)
      }
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
})

// --- 型定義 ---
type GameMode = 'private' | 'random_1v1' | 'random_4p'
type GameState = 'waiting' | 'deciding_turn' | 'playing' | 'game_over'
type PlayerStatus = 'active' | 'finished' | 'dropped'
type HandAction = 'none' | 'left' | 'right' | 'both'

interface PlayerState {
  playerId: string
  playerName: string
  socketId: string
  hands: { left: boolean; right: boolean }
  selectedAction: HandAction | null
  selectedCall: number | null
  preference: number | null // 1〜Nの希望順位
  status: PlayerStatus
  isOnline: boolean
  callsMade: number
  callsHit: number
  avatar: string
  themeColor: string
  title: string
}

interface SyncedPlayerState extends PlayerState {
  hasSubmittedAction: boolean
  hasSubmittedPreference: boolean
  disconnectDeadline: number | null
  disconnectRemainingMs: number | null
}

interface DisconnectedPlayerInfo {
  playerId: string
  playerName: string
  disconnectDeadline: number
  disconnectRemainingMs: number
}

interface RankEntry {
  playerId: string
  playerName: string
  rank: number
  reason: 'finished' | 'dropped' | 'surrendered'
}

interface QueueEntry {
  socketId: string
  playerId: string
  playerName: string
  avatar?: string
  themeColor?: string
  title?: string
}

interface Room {
  id: string
  mode: GameMode
  maxPlayers: number
  players: string[] // playerIdの配列
  turnOrder: string[] // 確定した順番 (playerIdの配列)
  currentTurnIndex: number // 現在の親の turnOrder インデックス
  currentTurnPlayerId: string // 現在の親プレイヤーID
  turnNumber: number // 単調増加ターン番号 (1〜)
  createdAt: Date
  lastActivityAt: number
  phaseUpdatedAt: number
  gameState: GameState
  playerStates: Map<string, PlayerState> // Key: playerId
  rematchRequests: Set<string> // Set of playerId
  scores: Map<string, number> // Key: playerId
  rankings: RankEntry[]
  matchSaved: boolean
  disconnectTimers: Map<string, NodeJS.Timeout> // Key: playerId
  disconnectDeadlines: Map<string, number> // Key: playerId -> epoch ms
  preferenceStartTimer?: NodeJS.Timeout
  privateHostId?: string
}

const rooms = new Map<string, Room>()

// ランダムマッチキュー
const queue1v1: QueueEntry[] = []
const queue4p: QueueEntry[] = []

// 切断猶予時間（20秒に統一）
const DISCONNECT_GRACE_MS = 20000

// 定期クリーナーの設定 (5分ごと)
const CLEANUP_INTERVAL = 5 * 60 * 1000
const WAITING_MAX_AGE = 30 * 60 * 1000
const INACTIVE_MAX_AGE = 60 * 60 * 1000

function clearRoomTimers(room: Room) {
  room.disconnectTimers.forEach((timer) => clearTimeout(timer))
  room.disconnectTimers.clear()
  room.disconnectDeadlines.clear()
  if (room.preferenceStartTimer) {
    clearTimeout(room.preferenceStartTimer)
    room.preferenceStartTimer = undefined
  }
}

setInterval(() => {
  const now = Date.now()
  rooms.forEach((room, roomId) => {
    const isWaitingExpired = room.gameState === 'waiting' && now - room.createdAt.getTime() > WAITING_MAX_AGE
    const isInactiveExpired = now - room.lastActivityAt > INACTIVE_MAX_AGE

    if (isWaitingExpired || isInactiveExpired) {
      clearRoomTimers(room)
      rooms.delete(roomId)
      console.log(
        `[Cleaner] 🧹 放置ルームを自動削除しました: ${roomId} (理由: ${
          isWaitingExpired ? '30分待機放置' : '60分操作放置'
        })`
      )
    }
  })
}, CLEANUP_INTERVAL)

// プレイヤー名のサニタイズ
function sanitizePlayerName(name?: string): string {
  if (typeof name === 'string') {
    const trimmed = name.trim().slice(0, 12)
    if (trimmed) return trimmed
  }
  return 'プレイヤー'
}

// DBからプレイヤーの装飾プロフィールを非同期補完（取得失敗でも対戦に影響なし）
async function hydratePlayerProfileInRoom(roomId: string, playerId: string) {
  const preview = await fetchPlayerProfilePreview(playerId)
  const room = rooms.get(roomId)
  const ps = room?.playerStates.get(playerId)
  if (!room || !ps) return
  ps.avatar = preview.avatar
  ps.themeColor = preview.themeColor
  ps.title = preview.title
}

async function hydrateQueueEntryProfile(entry: QueueEntry) {
  const preview = await fetchPlayerProfilePreview(entry.playerId)
  entry.avatar = preview.avatar
  entry.themeColor = preview.themeColor
  entry.title = preview.title
}

// 試合決着時のDB保存トリガー（二重保存防止ガード＋スナップショット確保）
function triggerMatchSave(room: Room) {
  if (room.matchSaved) return
  room.matchSaved = true

  const participants: MatchParticipantResult[] = []
  const seenIds = new Set<string>()

  for (const entry of room.rankings) {
    if (seenIds.has(entry.playerId)) continue
    seenIds.add(entry.playerId)
    const ps = room.playerStates.get(entry.playerId)
    participants.push({
      playerId: entry.playerId,
      playerName: entry.playerName || ps?.playerName || 'プレイヤー',
      rank: entry.rank,
      reason: entry.reason,
      callsMade: ps?.callsMade ?? 0,
      callsHit: ps?.callsHit ?? 0,
    })
  }

  // 万が一 rankings に含まれていない参加者がいれば末尾に補完
  room.playerStates.forEach((ps, pId) => {
    if (seenIds.has(pId)) return
    seenIds.add(pId)
    participants.push({
      playerId: pId,
      playerName: ps.playerName,
      rank: participants.length + 1,
      reason: ps.status === 'dropped' ? 'dropped' : 'finished',
      callsMade: ps.callsMade,
      callsHit: ps.callsHit,
    })
  })

  void saveMatchResultToDb({
    roomId: room.id,
    mode: room.mode,
    playerCount: Math.max(room.players.length, participants.length),
    participants,
  })
}

// 切断猶予中のアクティブプレイヤー一覧を構築
function getDisconnectedPlayersInfo(room: Room, now = Date.now()): DisconnectedPlayerInfo[] {
  const list: DisconnectedPlayerInfo[] = []
  room.playerStates.forEach((ps) => {
    if (ps.status === 'active' && !ps.isOnline) {
      const deadline = room.disconnectDeadlines.get(ps.playerId)
      if (deadline !== undefined) {
        list.push({
          playerId: ps.playerId,
          playerName: ps.playerName,
          disconnectDeadline: deadline,
          disconnectRemainingMs: Math.max(0, deadline - now),
        })
      }
    }
  })
  return list
}

// PlayerState配列のディープコピー（送信前の参照破壊防止）
function clonePlayerStates(playerStates: Map<string, PlayerState>): PlayerState[] {
  return Array.from(playerStates.values()).map((ps) => ({
    ...ps,
    hands: { ...ps.hands },
  }))
}

// 同期用 PlayerState 配列（他プレイヤーの未公開アクションを伏せつつ提出済みフラグ・切断期限を付与）
function clonePlayerStatesForSync(
  room: Room,
  viewerPlayerId?: string,
  revealActions = false,
  now = Date.now()
): SyncedPlayerState[] {
  return Array.from(room.playerStates.values()).map((ps) => {
    const canSeeSecret = revealActions || (viewerPlayerId !== undefined && ps.playerId === viewerPlayerId)
    const deadline = !ps.isOnline && ps.status === 'active' ? room.disconnectDeadlines.get(ps.playerId) ?? null : null
    return {
      ...ps,
      hands: { ...ps.hands },
      selectedAction: canSeeSecret ? ps.selectedAction : null,
      selectedCall: canSeeSecret ? ps.selectedCall : null,
      hasSubmittedAction: ps.selectedAction !== null,
      hasSubmittedPreference: ps.preference !== null,
      disconnectDeadline: deadline,
      disconnectRemainingMs: deadline !== null ? Math.max(0, deadline - now) : null,
    }
  })
}

// Single Source of Truth 同期ペイロードを構築
function buildRoomSyncPayload(room: Room, viewerPlayerId?: string, syncReason = 'sync') {
  const now = Date.now()
  const currentTurnPlayerId =
    room.turnOrder.length > 0
      ? room.turnOrder[room.currentTurnIndex] || room.currentTurnPlayerId
      : room.currentTurnPlayerId

  const readyPlayerIds: string[] = []
  const preferenceSubmittedPlayerIds: string[] = []

  room.playerStates.forEach((ps) => {
    if (ps.status === 'active' && ps.selectedAction !== null) {
      readyPlayerIds.push(ps.playerId)
    }
    if (ps.preference !== null) {
      preferenceSubmittedPlayerIds.push(ps.playerId)
    }
  })

  const disconnectedPlayers = getDisconnectedPlayersInfo(room, now)

  return {
    roomId: room.id,
    mode: room.mode,
    maxPlayers: room.maxPlayers,
    gameState: room.gameState,
    phase: room.gameState,
    players: [...room.players],
    turnOrder: [...room.turnOrder],
    currentTurnIndex: room.currentTurnIndex,
    currentTurnPlayerId,
    turnNumber: room.turnNumber,
    playerStates: clonePlayerStatesForSync(room, viewerPlayerId, false, now),
    readyPlayerIds,
    preferenceSubmittedPlayerIds,
    rematchRequestedPlayerIds: Array.from(room.rematchRequests),
    disconnectedPlayers,
    scores: getScoresObject(room.scores),
    rankings: room.rankings.map((r) => ({ ...r })),
    serverTime: now,
    syncReason,
  }
}

// 進行中のアクティブマッチに該当 playerId が所属しているか照会（状態は一切変更しない）
function findActiveRoomForPlayer(playerId?: string, preferredRoomId?: string): Room | undefined {
  if (!playerId) return undefined

  const isActiveInProgressRoom = (r: Room | undefined): boolean => {
    if (!r) return false
    if (r.gameState !== 'deciding_turn' && r.gameState !== 'playing') return false
    const ps = r.playerStates.get(playerId)
    return Boolean(ps && ps.status === 'active')
  }

  if (preferredRoomId) {
    const preferred = rooms.get(preferredRoomId)
    if (isActiveInProgressRoom(preferred)) return preferred
  }

  for (const r of rooms.values()) {
    if (isActiveInProgressRoom(r)) {
      return r
    }
  }
  return undefined
}

function emitActiveRoomFound(socket: Socket, room: Room, playerId: string) {
  const now = Date.now()
  socket.emit('active_room_found', {
    roomId: room.id,
    gameState: room.gameState,
    phase: room.gameState,
    players: [...room.players],
    playerStates: clonePlayerStatesForSync(room, playerId, false, now),
    serverTime: now,
  })
}

// フェーズ遷移ログ付きヘルパー
function transitionRoomPhase(room: Room, nextPhase: GameState, reason: string) {
  const prevPhase = room.gameState
  room.gameState = nextPhase
  room.phaseUpdatedAt = Date.now()
  room.lastActivityAt = room.phaseUpdatedAt
  console.log(
    `[Phase] 🔀 [${room.id}] ${prevPhase} -> ${nextPhase} (reason=${reason}, turn=${room.turnNumber}, parent=${room.currentTurnPlayerId || '-'})`
  )
}

// 単一クライアントへ最新ルーム状態を送信
function sendRoomSync(socket: Socket, room: Room, viewerPlayerId: string | undefined, reason: string) {
  const payload = buildRoomSyncPayload(room, viewerPlayerId, reason)
  console.log(
    `[Sync] 📡 room_sync [${room.id}] to=${viewerPlayerId || socket.id} phase=${room.gameState} turn=${room.turnNumber} reason=${reason}`
  )
  socket.emit('room_sync', payload)
}

// 4桁の重複しない合言葉（ルームID）を生成
function generateRoomId(): string {
  let id = ''
  do {
    id = Math.floor(1000 + Math.random() * 9000).toString()
  } while (rooms.has(id))
  return id
}

// 残り本数計算ヘルパー
function getHandCount(hands: { left: boolean; right: boolean }): number {
  return (hands.left ? 1 : 0) + (hands.right ? 1 : 0)
}

// スコアMapをプレーンオブジェクトに変換
function getScoresObject(scoresMap: Map<string, number>): Record<string, number> {
  const obj: Record<string, number> = {}
  scoresMap.forEach((score, pId) => {
    obj[pId] = score
  })
  return obj
}

// ルームとプレイヤー状態を roomId / playerId / socket.id から確実に解決
function findRoomAndPlayer(
  socket: Socket,
  roomId?: string,
  playerId?: string
): { room?: Room; pState?: PlayerState } {
  let room = roomId ? rooms.get(roomId) : undefined

  if (!room && playerId) {
    for (const r of rooms.values()) {
      if (r.players.includes(playerId) || r.playerStates.has(playerId)) {
        room = r
        break
      }
    }
  }

  if (!room) {
    for (const r of rooms.values()) {
      for (const ps of r.playerStates.values()) {
        if (ps.socketId === socket.id) {
          room = r
          break
        }
      }
      if (room) break
    }
  }

  if (!room) return {}

  let pState = playerId ? room.playerStates.get(playerId) : undefined
  if (!pState) {
    for (const ps of room.playerStates.values()) {
      if (ps.socketId === socket.id) {
        pState = ps
        break
      }
    }
  }

  return { room, pState }
}

// 再接続等でソケットIDが変わった場合も含め、既存プレイヤーへ確実に再紐づけ
function rebindSocketToPlayer(
  socket: Socket,
  room: Room,
  pState: PlayerState,
  playerName?: string,
  source = 'sync'
): boolean {
  const prevSocketId = pState.socketId
  const wasOffline = !pState.isOnline
  const hadDisconnectTimer = room.disconnectTimers.has(pState.playerId)

  if (hadDisconnectTimer) {
    clearTimeout(room.disconnectTimers.get(pState.playerId)!)
    room.disconnectTimers.delete(pState.playerId)
  }
  room.disconnectDeadlines.delete(pState.playerId)

  pState.socketId = socket.id
  pState.isOnline = true

  if (playerName) {
    pState.playerName = sanitizePlayerName(playerName)
  }

  if (pState.status === 'dropped' && room.gameState !== 'game_over') {
    pState.status = 'active'
    room.rankings = room.rankings.filter((r) => r.playerId !== pState.playerId)
  }

  if (!socket.rooms.has(room.id)) {
    socket.join(room.id)
  }

  room.lastActivityAt = Date.now()

  if (prevSocketId !== socket.id || wasOffline || hadDisconnectTimer) {
    const now = Date.now()
    console.log(
      `[Reconnect] 🔌 [${room.id}] ${pState.playerName}(${pState.playerId}) socket:${prevSocketId}->${socket.id} phase=${room.gameState} via=${source}`
    )
    const readyPlayerIds: string[] = []
    room.playerStates.forEach((ps) => {
      if (ps.status === 'active' && ps.selectedAction !== null) {
        readyPlayerIds.push(ps.playerId)
      }
    })
    socket.to(room.id).emit('opponent_reconnected', {
      playerId: pState.playerId,
      playerName: pState.playerName,
      message: `${pState.playerName} が再接続しました！`,
      playerStates: clonePlayerStatesForSync(room, undefined, false, now),
      readyPlayerIds,
      disconnectedPlayers: getDisconnectedPlayersInfo(room, now),
      serverTime: now,
    })
    return true
  }

  return false
}

// キューのステータスを通知
function broadcastQueueStatus(mode: 'random_1v1' | 'random_4p', current: number, target: number) {
  const queue = mode === 'random_1v1' ? queue1v1 : queue4p
  queue.forEach((entry) => {
    const socket = io.sockets.sockets.get(entry.socketId)
    if (socket) {
      socket.emit('queue_status', { current, target, mode })
    }
  })
}

// キューからソケットを除外
function removeFromQueues(socketId: string) {
  const idx1 = queue1v1.findIndex((e) => e.socketId === socketId)
  if (idx1 !== -1) {
    queue1v1.splice(idx1, 1)
    broadcastQueueStatus('random_1v1', queue1v1.length, 2)
  }
  const idx4 = queue4p.findIndex((e) => e.socketId === socketId)
  if (idx4 !== -1) {
    queue4p.splice(idx4, 1)
    broadcastQueueStatus('random_4p', queue4p.length, 4)
  }
}

// ランダムマッチルーム生成
function createRandomRoom(entries: QueueEntry[], mode: GameMode, maxPlayers: number) {
  const roomId = generateRoomId()
  const now = Date.now()
  const players: string[] = []
  const playerStates = new Map<string, PlayerState>()
  const scores = new Map<string, number>()

  entries.forEach((entry, index) => {
    let playerId = entry.playerId || `p_${entry.socketId.substring(0, 6)}_${index}`
    if (playerStates.has(playerId)) {
      playerId = `${playerId}_${index}`
    }
    players.push(playerId)
    playerStates.set(playerId, {
      playerId,
      playerName: sanitizePlayerName(entry.playerName),
      socketId: entry.socketId,
      hands: { left: true, right: true },
      selectedAction: null,
      selectedCall: null,
      preference: null,
      status: 'active',
      isOnline: true,
      callsMade: 0,
      callsHit: 0,
      avatar: entry.avatar || DEFAULT_AVATAR,
      themeColor: entry.themeColor || DEFAULT_THEME_COLOR,
      title: entry.title || DEFAULT_TITLE,
    })
    scores.set(playerId, 0)
  })

  const room: Room = {
    id: roomId,
    mode,
    maxPlayers,
    players,
    turnOrder: [],
    currentTurnIndex: 0,
    currentTurnPlayerId: '',
    turnNumber: 0,
    createdAt: new Date(),
    lastActivityAt: now,
    phaseUpdatedAt: now,
    gameState: 'deciding_turn',
    playerStates,
    rematchRequests: new Set(),
    scores,
    rankings: [],
    matchSaved: false,
    disconnectTimers: new Map(),
    disconnectDeadlines: new Map(),
  }

  rooms.set(roomId, room)

  entries.forEach((entry, index) => {
    const socket = io.sockets.sockets.get(entry.socketId)
    if (socket) {
      socket.join(roomId)
    }
    const pId = players[index]
    if (pId && !entry.avatar) {
      void hydratePlayerProfileInRoom(roomId, pId)
    }
  })

  console.log(`[Phase] 🎲 ランダムマッチ成立 [${mode}]: ルーム ${roomId}, phase=deciding_turn, 参加者: ${players.join(', ')}`)

  io.to(roomId).emit('match_found', {
    roomId,
    gameState: room.gameState,
    players,
    maxPlayers,
    playerStates: clonePlayerStatesForSync(room, undefined, false, now),
  })
}

// キューチェック
function checkQueue() {
  while (queue1v1.length >= 2) {
    const e1 = queue1v1.shift()!
    const e2 = queue1v1.shift()!
    createRandomRoom([e1, e2], 'random_1v1', 2)
  }
  while (queue4p.length >= 4) {
    const e1 = queue4p.shift()!
    const e2 = queue4p.shift()!
    const e3 = queue4p.shift()!
    const e4 = queue4p.shift()!
    createRandomRoom([e1, e2, e3, e4], 'random_4p', 4)
  }
}

// アクティブなプレイヤーリストを取得
function getActivePlayers(room: Room): string[] {
  return room.turnOrder.length > 0
    ? room.turnOrder.filter((pId) => room.playerStates.get(pId)?.status === 'active')
    : room.players.filter((pId) => room.playerStates.get(pId)?.status === 'active')
}

// 次のアクティブな親プレイヤーIDを取得
function getNextTurnPlayerId(room: Room): string {
  const active = getActivePlayers(room)
  if (active.length === 0) return ''

  for (let i = 1; i <= room.turnOrder.length; i++) {
    const idx = (room.currentTurnIndex + i) % room.turnOrder.length
    const pId = room.turnOrder[idx]
    if (room.playerStates.get(pId)?.status === 'active') {
      room.currentTurnIndex = idx
      room.currentTurnPlayerId = pId
      return pId
    }
  }
  return active[0]
}

// 希望順位が全員分揃っているか判定し、揃っていれば順番を確定して playing へ遷移
function checkAndFinalizeTurnPreference(room: Room): boolean {
  if (room.gameState !== 'deciding_turn') return false

  const activePlayers = room.players.filter((id) => room.playerStates.get(id)?.status === 'active')
  if (activePlayers.length === 0) return false

  const allSubmitted = activePlayers.every((id) => {
    const state = room.playerStates.get(id)
    return state && state.preference !== null
  })

  if (!allSubmitted) return false

  console.log(`[Phase] 📊 全員の希望順位が揃ったため順番を確定します [${room.id}]`)

  const numPlayers = activePlayers.length
  const assignedOrder: string[] = new Array(numPlayers).fill('')
  const rankCounts = new Map<number, string[]>()

  activePlayers.forEach((pId) => {
    const pref = room.playerStates.get(pId)?.preference || 1
    if (!rankCounts.has(pref)) rankCounts.set(pref, [])
    rankCounts.get(pref)!.push(pId)
  })

  const unassignedPlayers: string[] = []

  rankCounts.forEach((pIds, rank) => {
    if (pIds.length === 1) {
      const pId = pIds[0]
      const idx = rank - 1
      if (idx >= 0 && idx < numPlayers && !assignedOrder[idx]) {
        assignedOrder[idx] = pId
      } else {
        unassignedPlayers.push(pId)
      }
    } else {
      pIds.forEach((pId) => unassignedPlayers.push(pId))
    }
  })

  const availableIndices: number[] = []
  for (let i = 0; i < numPlayers; i++) {
    if (!assignedOrder[i]) availableIndices.push(i)
  }

  availableIndices.sort(() => Math.random() - 0.5)
  unassignedPlayers.sort(() => Math.random() - 0.5)

  unassignedPlayers.forEach((pId, idx) => {
    const targetIdx = availableIndices[idx]
    assignedOrder[targetIdx] = pId
  })

  room.turnOrder = assignedOrder
  room.currentTurnIndex = 0
  room.currentTurnPlayerId = room.turnOrder[0] || ''
  room.turnNumber = 1

  transitionRoomPhase(room, 'playing', 'all_preferences_submitted')
  console.log(`[Phase] 🎯 順番確定 [${room.id}]: ${room.turnOrder.join(' -> ')} (先攻: ${room.currentTurnPlayerId})`)

  const now = Date.now()
  io.to(room.id).emit('turn_preference_result', {
    roomId: room.id,
    gameState: room.gameState,
    turnOrder: room.turnOrder,
    firstPlayerId: room.currentTurnPlayerId,
    currentTurnPlayerId: room.currentTurnPlayerId,
    turnNumber: room.turnNumber,
    playerStates: clonePlayerStatesForSync(room, undefined, false, now),
    scores: getScoresObject(room.scores),
    serverTime: now,
  })

  if (room.preferenceStartTimer) {
    clearTimeout(room.preferenceStartTimer)
  }
  const scheduledTurnNumber = room.turnNumber
  room.preferenceStartTimer = setTimeout(() => {
    room.preferenceStartTimer = undefined
    const currentRoom = rooms.get(room.id)
    if (
      currentRoom &&
      currentRoom.gameState === 'playing' &&
      currentRoom.turnNumber === scheduledTurnNumber
    ) {
      const hasAnyAction = Array.from(currentRoom.playerStates.values()).some(
        (ps) => ps.status === 'active' && ps.selectedAction !== null
      )
      if (hasAnyAction) {
        currentRoom.playerStates.forEach((ps) => {
          const targetSocket = io.sockets.sockets.get(ps.socketId)
          if (targetSocket) {
            sendRoomSync(targetSocket, currentRoom, ps.playerId, 'game_start_sync')
          }
        })
      } else {
        const emitNow = Date.now()
        io.to(currentRoom.id).emit('game_start', {
          roomId: currentRoom.id,
          gameState: currentRoom.gameState,
          currentTurnPlayerId: currentRoom.currentTurnPlayerId,
          turnOrder: currentRoom.turnOrder,
          turnNumber: currentRoom.turnNumber,
          players: clonePlayerStatesForSync(currentRoom, undefined, false, emitNow),
          disconnectedPlayers: getDisconnectedPlayersInfo(currentRoom, emitNow),
          scores: getScoresObject(currentRoom.scores),
          serverTime: emitNow,
        })
      }
    }
  }, 2000)

  return true
}

// アクティブ全員のアクションが揃っているか判定し、揃っていればターン解決を実行
function checkAndResolveTurn(room: Room): boolean {
  if (room.gameState !== 'playing') return false

  const activePlayers = getActivePlayers(room)
  if (activePlayers.length <= 1) return false

  const allSubmitted = activePlayers.every((id) => {
    const state = room.playerStates.get(id)
    return state && state.selectedAction !== null
  })

  if (!allSubmitted) return false

  // 現在の親がアクティブであることを保証
  let attackerId = room.turnOrder[room.currentTurnIndex] || room.currentTurnPlayerId
  let attackerState = room.playerStates.get(attackerId)
  if (!attackerState || attackerState.status !== 'active') {
    attackerId = getNextTurnPlayerId(room)
    attackerState = room.playerStates.get(attackerId)
  }
  if (!attackerState) return false

  // リセット前の各プレイヤーのアクションを保存
  const turnActions: Record<string, HandAction | null> = {}
  room.playerStates.forEach((ps, pId) => {
    turnActions[pId] = ps.selectedAction
  })

  let calculatedTotal = 0
  activePlayers.forEach((id) => {
    const st = room.playerStates.get(id)!
    if (st.selectedAction === 'both') calculatedTotal += 2
    else if (st.selectedAction === 'left' || st.selectedAction === 'right') calculatedTotal += 1
  })

  const resolvedTurnNumber = room.turnNumber
  const isMatch = attackerState.selectedCall === calculatedTotal
  let newlyFinishedPlayerId: string | null = null

  // 親としてコールした回数・的中回数を記録
  attackerState.callsMade += 1
  if (isMatch) {
    attackerState.callsHit += 1
    if (attackerState.hands.left) attackerState.hands.left = false
    else if (attackerState.hands.right) attackerState.hands.right = false

    if (getHandCount(attackerState.hands) === 0) {
      attackerState.status = 'finished'
      newlyFinishedPlayerId = attackerId
      const finishedCount = room.rankings.filter((r) => r.reason === 'finished').length
      const rank = finishedCount + 1
      room.rankings.push({
        playerId: attackerId,
        playerName: attackerState.playerName,
        rank,
        reason: 'finished',
      })
      console.log(`[Phase] 🏆 プレイヤー上がり [${room.id}]: ${attackerState.playerName} (${attackerId}) (順位: ${rank}位)`)
    }
  }

  const nextTurnPlayerId = getNextTurnPlayerId(room)
  room.currentTurnPlayerId = nextTurnPlayerId

  const remainingActive = getActivePlayers(room)
  let isGameOver = false

  if (remainingActive.length <= 1) {
    isGameOver = true
    if (remainingActive.length === 1) {
      const lastPlayerId = remainingActive[0]
      const lastState = room.playerStates.get(lastPlayerId)!
      lastState.status = 'finished'
      if (!room.rankings.some((r) => r.playerId === lastPlayerId)) {
        room.rankings.push({
          playerId: lastPlayerId,
          playerName: lastState.playerName,
          rank: room.rankings.length + 1,
          reason: 'finished',
        })
      }
    }

    // finished を上位、途中脱落/降参を下位として順位を正規化
    const finishedEntries = room.rankings.filter((r) => r.reason === 'finished')
    const eliminatedEntries = room.rankings.filter((r) => r.reason !== 'finished')
    room.rankings = [...finishedEntries, ...eliminatedEntries].map((r, idx) => ({
      ...r,
      rank: idx + 1,
    }))

    const firstRanker = room.rankings.find((r) => r.rank === 1)
    if (firstRanker) {
      const currentScore = room.scores.get(firstRanker.playerId) || 0
      room.scores.set(firstRanker.playerId, currentScore + 1)
    }
    room.turnNumber += 1
    clearRoomTimers(room)
    transitionRoomPhase(room, 'game_over', 'match_finished')
    triggerMatchSave(room)
  } else {
    room.turnNumber += 1
    room.lastActivityAt = Date.now()
    console.log(
      `[Phase] ⚔️ ターン解決 [${room.id}] turn=${resolvedTurnNumber}->${room.turnNumber} call=${attackerState.selectedCall} total=${calculatedTotal} match=${isMatch} nextParent=${nextTurnPlayerId}`
    )
  }

  // リセット前の selectedAction を保持したディープコピーでペイロードを作成
  const turnResultPayload = {
    roomId: room.id,
    resolvedTurnNumber,
    turnNumber: room.turnNumber,
    currentCall: attackerState.selectedCall,
    attackerPlayerId: attackerId,
    attackerPlayerName: attackerState.playerName,
    attackerAction: attackerState.selectedAction,
    turnActions,
    calculatedTotal,
    isMatch,
    newlyFinishedPlayerId,
    nextTurnPlayerId,
    playerStates: clonePlayerStates(room.playerStates),
    scores: getScoresObject(room.scores),
    rankings: room.rankings.map((r) => ({ ...r })),
    isGameOver,
    serverTime: Date.now(),
  }

  // ディープコピー作成後にサーバー内部状態をリセット
  room.playerStates.forEach((ps) => {
    ps.selectedAction = null
    ps.selectedCall = null
  })

  io.to(room.id).emit('turn_result', turnResultPayload)
  return true
}

// タイムアウト脱落・降参の共通処理（2人戦の不戦勝/降参決着・3〜4人戦の安全な試合続行）
function eliminatePlayerFromMatch(
  roomId: string,
  eliminatedPlayerId: string,
  reason: 'dropped' | 'surrendered',
  surrenderingSocket?: Socket
) {
  const currentRoom = rooms.get(roomId)
  if (!currentRoom) return

  const timer = currentRoom.disconnectTimers.get(eliminatedPlayerId)
  if (timer) {
    clearTimeout(timer)
    currentRoom.disconnectTimers.delete(eliminatedPlayerId)
  }
  currentRoom.disconnectDeadlines.delete(eliminatedPlayerId)

  if (currentRoom.gameState === 'waiting' || currentRoom.gameState === 'game_over') return

  const latestState = currentRoom.playerStates.get(eliminatedPlayerId)
  if (!latestState || latestState.status !== 'active') return
  if (reason === 'dropped' && latestState.isOnline) return

  const pName = latestState.playerName
  if (reason === 'surrendered') {
    console.log(`[Phase] 🏳️ 降参受理 [${roomId}] ${pName}(${eliminatedPlayerId}) phase=${currentRoom.gameState}`)
  } else {
    console.log(`[Reconnect] ⏰ ${DISCONNECT_GRACE_MS / 1000}秒経過・タイムアウト脱落 [${roomId}] ${pName}(${eliminatedPlayerId})`)
  }

  latestState.status = 'dropped'
  latestState.selectedAction = null
  latestState.selectedCall = null
  currentRoom.rematchRequests.delete(eliminatedPlayerId)

  if (!currentRoom.rankings.some((r) => r.playerId === eliminatedPlayerId)) {
    currentRoom.rankings.push({
      playerId: eliminatedPlayerId,
      playerName: pName,
      rank: 999,
      reason,
    })
  }

  const active = getActivePlayers(currentRoom)
  const now = Date.now()

  if (active.length <= 1) {
    if (active.length === 1) {
      const survivorId = active[0]
      const survivorState = currentRoom.playerStates.get(survivorId)
      if (survivorState) {
        survivorState.status = 'finished'
      }
      if (!currentRoom.rankings.some((r) => r.playerId === survivorId)) {
        const firstElimIdx = currentRoom.rankings.findIndex((r) => r.reason !== 'finished')
        const survivorEntry: RankEntry = {
          playerId: survivorId,
          playerName: survivorState?.playerName || 'プレイヤー',
          rank: 1,
          reason: 'finished',
        }
        if (firstElimIdx === -1) {
          currentRoom.rankings.push(survivorEntry)
        } else {
          currentRoom.rankings.splice(firstElimIdx, 0, survivorEntry)
        }
      }
    }

    // finished を上位、dropped / surrendered を下位として順位を再採番
    const finishedEntries = currentRoom.rankings.filter((r) => r.reason === 'finished')
    const eliminatedEntries = currentRoom.rankings.filter((r) => r.reason !== 'finished')
    currentRoom.rankings = [...finishedEntries, ...eliminatedEntries].map((r, idx) => ({
      ...r,
      rank: idx + 1,
    }))

    const firstRanker = currentRoom.rankings.find((r) => r.rank === 1)
    if (firstRanker) {
      const currentScore = currentRoom.scores.get(firstRanker.playerId) || 0
      currentRoom.scores.set(firstRanker.playerId, currentScore + 1)
    }

    clearRoomTimers(currentRoom)
    currentRoom.turnNumber += 1
    transitionRoomPhase(
      currentRoom,
      'game_over',
      reason === 'surrendered' ? 'player_surrendered' : 'player_dropped_timeout'
    )
    triggerMatchSave(currentRoom)

    const dropMsg =
      reason === 'surrendered'
        ? `${pName} が降参しました。`
        : `${pName} がタイムアウトにより脱落しました。`

    const gameOverMsg =
      reason === 'surrendered'
        ? `${pName} が降参したため、試合が終了しました。`
        : `${pName} の接続が切れたため、試合が終了しました。`

    io.to(roomId).emit('player_dropped', {
      playerId: eliminatedPlayerId,
      playerName: pName,
      reason,
      message: dropMsg,
      playerStates: clonePlayerStatesForSync(currentRoom, undefined, false, now),
      disconnectedPlayers: [],
      currentTurnPlayerId: currentRoom.currentTurnPlayerId,
      isGameOver: true,
      serverTime: now,
    })

    io.to(roomId).emit('game_over_result', {
      roomId,
      reason,
      surrenderedByPlayerId: reason === 'surrendered' ? eliminatedPlayerId : null,
      surrenderedByPlayerName: reason === 'surrendered' ? pName : null,
      rankings: currentRoom.rankings.map((r) => ({ ...r })),
      scores: getScoresObject(currentRoom.scores),
      playerStates: clonePlayerStatesForSync(currentRoom, undefined, false, now),
      message: gameOverMsg,
      serverTime: now,
    })
    return
  }

  // 3〜4人戦でまだ2人以上アクティブが残っている場合
  let parentSwitchedAndReset = false
  if (
    currentRoom.gameState === 'playing' &&
    (currentRoom.turnOrder[currentRoom.currentTurnIndex] === eliminatedPlayerId ||
      currentRoom.currentTurnPlayerId === eliminatedPlayerId)
  ) {
    const nextParentId = getNextTurnPlayerId(currentRoom)
    currentRoom.currentTurnPlayerId = nextParentId
    const nextParentState = currentRoom.playerStates.get(nextParentId)
    // 次の親が「子」として既に指だけ提出済み（コール未選択）だった場合は再入力できるようリセット
    if (nextParentState && nextParentState.selectedAction !== null && nextParentState.selectedCall === null) {
      nextParentState.selectedAction = null
      parentSwitchedAndReset = true
    }
  }

  // 降参本人はルームから離脱させ、即座に離脱完了を通知（以降 check_active_room でも戻されない）
  if (reason === 'surrendered' && surrenderingSocket) {
    latestState.isOnline = false
    surrenderingSocket.leave(roomId)
    surrenderingSocket.emit('surrender_confirmed', {
      roomId,
      playerId: eliminatedPlayerId,
      message: '降参して対戦から退出しました。',
    })
  }

  const dropMsg =
    reason === 'surrendered'
      ? `${pName} が降参して退出しました。`
      : `${pName} がタイムアウトにより脱落しました。`

  io.to(roomId).emit('player_dropped', {
    playerId: eliminatedPlayerId,
    playerName: pName,
    reason,
    message: dropMsg,
    playerStates: clonePlayerStatesForSync(currentRoom, undefined, false, now),
    disconnectedPlayers: getDisconnectedPlayersInfo(currentRoom, now),
    currentTurnPlayerId: currentRoom.currentTurnPlayerId,
    isGameOver: false,
    serverTime: now,
  })

  // 親交代で新親の入力をリセットした場合は、残存メンバーへ最新ルーム状態を同期
  if (parentSwitchedAndReset) {
    currentRoom.playerStates.forEach((ps) => {
      if (ps.playerId !== eliminatedPlayerId && ps.isOnline) {
        const targetSocket = io.sockets.sockets.get(ps.socketId)
        if (targetSocket) {
          sendRoomSync(targetSocket, currentRoom, ps.playerId, 'parent_switched_sync')
        }
      }
    })
    return
  }

  // 脱落・降参により残りのアクティブプレイヤー全員の入力が既に揃っていた場合のデッドロック防止
  if (currentRoom.gameState === 'deciding_turn') {
    checkAndFinalizeTurnPreference(currentRoom)
  } else if (currentRoom.gameState === 'playing') {
    checkAndResolveTurn(currentRoom)
  }
}

// タイムアウトによる確実な脱落処理
function handlePlayerDisconnectTimeout(roomId: string, droppedPlayerId: string) {
  eliminatePlayerFromMatch(roomId, droppedPlayerId, 'dropped')
}

// プレイヤー退出・切断処理
function leaveAllRooms(socketId: string, explicitLeave = false) {
  removeFromQueues(socketId)

  rooms.forEach((room, roomId) => {
    let targetPlayerId: string | null = null
    room.playerStates.forEach((pState, pId) => {
      if (pState.socketId === socketId) {
        targetPlayerId = pId
      }
    })

    if (targetPlayerId) {
      const pState = room.playerStates.get(targetPlayerId)!
      const pName = pState.playerName
      pState.isOnline = false
      room.lastActivityAt = Date.now()

      if (explicitLeave || room.gameState === 'waiting' || room.gameState === 'game_over') {
        const timer = room.disconnectTimers.get(targetPlayerId)
        if (timer) {
          clearTimeout(timer)
          room.disconnectTimers.delete(targetPlayerId)
        }
        room.disconnectDeadlines.delete(targetPlayerId)

        room.players = room.players.filter((id) => id !== targetPlayerId)
        room.turnOrder = room.turnOrder.filter((id) => id !== targetPlayerId)
        room.playerStates.delete(targetPlayerId)
        room.rematchRequests.delete(targetPlayerId)

        io.to(roomId).emit('opponent_left', {
          playerId: targetPlayerId,
          playerName: pName,
          message: `${pName} が退出しました。`,
          players: room.players,
          playerStates: clonePlayerStatesForSync(room, undefined, false),
        })

        if (room.players.length === 0) {
          clearRoomTimers(room)
          rooms.delete(roomId)
          console.log(`[Socket.io] 🧹 空のルームを削除しました: ${roomId}`)
        }
      } else {
        // ゲーム中の切断 (20秒猶予)
        if (pState.status !== 'active') return

        const tId = targetPlayerId
        const now = Date.now()
        const existingDeadline = room.disconnectDeadlines.get(tId)
        const deadline = existingDeadline ?? now + DISCONNECT_GRACE_MS

        if (!room.disconnectTimers.has(tId)) {
          room.disconnectDeadlines.set(tId, deadline)
          const remaining = Math.max(0, deadline - now)
          console.log(
            `[Reconnect] ⏳ 一時切断 [${roomId}] ${pName}(${tId}) phase=${room.gameState} ${Math.ceil(remaining / 1000)}秒猶予開始`
          )
          const timer = setTimeout(() => {
            handlePlayerDisconnectTimeout(roomId, tId)
          }, remaining)
          room.disconnectTimers.set(tId, timer)
        }

        const disconnectPayload = {
          playerId: tId,
          playerName: pName,
          message: `${pName} の接続が切れています。再接続を待っています...`,
          disconnectDeadline: deadline,
          disconnectRemainingMs: Math.max(0, deadline - now),
          disconnectedPlayers: getDisconnectedPlayersInfo(room, now),
          playerStates: clonePlayerStatesForSync(room, undefined, false, now),
          serverTime: now,
        }

        io.to(roomId).emit('opponent_disconnected', disconnectPayload)
        io.to(roomId).emit('opponent_reconnecting', disconnectPayload)
      }
    }
  })
}

// 4. Socket.io 接続イベント
io.on('connection', (socket) => {
  console.log(`[Socket.io] 🟢 クライアントが接続しました: ${socket.id}`)

  // 進行中マッチの有無を照会する専用イベント（タイマーを解除せず読み取り専用で確認）
  socket.on('check_active_room', (data?: { playerId?: string; roomId?: string }) => {
    const playerId = data?.playerId
    const activeRoom = findActiveRoomForPlayer(playerId, data?.roomId)

    if (activeRoom && playerId) {
      console.log(
        `[Sync] 🔎 進行中マッチ検出: playerId=${playerId} -> room=${activeRoom.id} phase=${activeRoom.gameState}`
      )
      emitActiveRoomFound(socket, activeRoom, playerId)
    } else {
      socket.emit('active_room_none', { roomId: data?.roomId || '' })
    }
  })

  // キュー参加 (1v1)
  socket.on('join_queue_1v1', (data?: { playerId?: string; playerName?: string }) => {
    const playerId = data?.playerId || 'p_' + socket.id.substring(0, 6)
    const activeRoom = findActiveRoomForPlayer(playerId)
    if (activeRoom) {
      emitActiveRoomFound(socket, activeRoom, playerId)
      return
    }

    leaveAllRooms(socket.id, true)
    const playerName = sanitizePlayerName(data?.playerName)

    if (!queue1v1.some((e) => e.socketId === socket.id)) {
      const entry: QueueEntry = { socketId: socket.id, playerId, playerName }
      queue1v1.push(entry)
      void hydrateQueueEntryProfile(entry)
      console.log(`[Socket.io] 👥 1v1キュー追加: ${playerName} (${playerId}) (現在待ち: ${queue1v1.length}人)`)
    }
    broadcastQueueStatus('random_1v1', queue1v1.length, 2)
    checkQueue()
  })

  // キュー参加 (4p)
  socket.on('join_queue_4p', (data?: { playerId?: string; playerName?: string }) => {
    const playerId = data?.playerId || 'p_' + socket.id.substring(0, 6)
    const activeRoom = findActiveRoomForPlayer(playerId)
    if (activeRoom) {
      emitActiveRoomFound(socket, activeRoom, playerId)
      return
    }

    leaveAllRooms(socket.id, true)
    const playerName = sanitizePlayerName(data?.playerName)

    if (!queue4p.some((e) => e.socketId === socket.id)) {
      const entry: QueueEntry = { socketId: socket.id, playerId, playerName }
      queue4p.push(entry)
      void hydrateQueueEntryProfile(entry)
      console.log(`[Socket.io] 👥 4pキュー追加: ${playerName} (${playerId}) (現在待ち: ${queue4p.length}人)`)
    }
    broadcastQueueStatus('random_4p', queue4p.length, 4)
    checkQueue()
  })

  // キューキャンセル
  socket.on('leave_queue', () => {
    removeFromQueues(socket.id)
    console.log(`[Socket.io] 🚫 キュー離脱: ${socket.id}`)
  })

  // 明示的な部屋退出
  socket.on('leave_room', () => {
    leaveAllRooms(socket.id, true)
  })

  // プライベートルーム作成
  socket.on('create_room', (data?: { playerId?: string; playerName?: string }) => {
    const playerId = data?.playerId || 'p_' + socket.id.substring(0, 6)
    const activeRoom = findActiveRoomForPlayer(playerId)
    if (activeRoom) {
      emitActiveRoomFound(socket, activeRoom, playerId)
      return
    }

    leaveAllRooms(socket.id, true)

    const playerName = sanitizePlayerName(data?.playerName)
    const roomId = generateRoomId()
    const now = Date.now()

    const room: Room = {
      id: roomId,
      mode: 'private',
      maxPlayers: 4,
      players: [playerId],
      turnOrder: [],
      currentTurnIndex: 0,
      currentTurnPlayerId: playerId,
      turnNumber: 0,
      createdAt: new Date(),
      lastActivityAt: now,
      phaseUpdatedAt: now,
      gameState: 'waiting',
      playerStates: new Map([
        [
          playerId,
          {
            playerId,
            playerName,
            socketId: socket.id,
            hands: { left: true, right: true },
            selectedAction: null,
            selectedCall: null,
            preference: null,
            status: 'active',
            isOnline: true,
            callsMade: 0,
            callsHit: 0,
            avatar: DEFAULT_AVATAR,
            themeColor: DEFAULT_THEME_COLOR,
            title: DEFAULT_TITLE,
          },
        ],
      ]),
      rematchRequests: new Set(),
      scores: new Map([[playerId, 0]]),
      rankings: [],
      matchSaved: false,
      disconnectTimers: new Map(),
      disconnectDeadlines: new Map(),
      privateHostId: playerId,
    }

    rooms.set(roomId, room)
    socket.join(roomId)
    void hydratePlayerProfileInRoom(roomId, playerId)
    console.log(`[Socket.io] 🏠 プライベート合言葉ルーム作成: ${roomId} (ホスト: ${playerName} / ${playerId})`)

    socket.emit('room_created', {
      roomId,
      players: room.players,
      playerStates: clonePlayerStatesForSync(room, playerId, false, now),
    })
  })

  // プライベート合言葉ルーム参加 (2〜4人)
  socket.on('join_room', (data: { roomId?: string; playerId?: string; playerName?: string } | string) => {
    const roomId = typeof data === 'string' ? data : data?.roomId
    const playerId = typeof data === 'string' ? 'p_' + socket.id.substring(0, 6) : data?.playerId || 'p_' + socket.id
    const playerName = typeof data === 'string' ? 'プレイヤー' : sanitizePlayerName(data?.playerName)

    const activeRoom = findActiveRoomForPlayer(playerId)
    if (activeRoom) {
      emitActiveRoomFound(socket, activeRoom, playerId)
      return
    }

    if (!roomId) {
      socket.emit('room_error', { message: '合言葉を入力してください。' })
      return
    }

    const room = rooms.get(roomId)
    if (!room) {
      socket.emit('room_error', { message: '指定された合言葉の部屋が存在しません。' })
      return
    }

    if (room.gameState !== 'waiting') {
      const existingState = room.playerStates.get(playerId)
      if (existingState) {
        rebindSocketToPlayer(socket, room, existingState, playerName, 'join_room_existing')
        sendRoomSync(socket, room, playerId, 'join_room_resync')
        return
      }
      socket.emit('room_error', { message: 'この部屋はすでにゲームが開始されています。' })
      return
    }

    if (!room.players.includes(playerId) && room.players.length >= room.maxPlayers) {
      socket.emit('room_error', { message: 'この部屋はすでに満室（4人）です。' })
      return
    }

    const alreadyInThisRoom = room.players.includes(playerId)
    if (!alreadyInThisRoom) {
      leaveAllRooms(socket.id, true)
      room.players.push(playerId)
    }

    const now = Date.now()
    room.lastActivityAt = now
    socket.join(roomId)

    room.playerStates.set(playerId, {
      playerId,
      playerName,
      socketId: socket.id,
      hands: { left: true, right: true },
      selectedAction: null,
      selectedCall: null,
      preference: null,
      status: 'active',
      isOnline: true,
      callsMade: 0,
      callsHit: 0,
      avatar: DEFAULT_AVATAR,
      themeColor: DEFAULT_THEME_COLOR,
      title: DEFAULT_TITLE,
    })
    if (!room.scores.has(playerId)) {
      room.scores.set(playerId, 0)
    }
    void hydratePlayerProfileInRoom(roomId, playerId)

    console.log(`[Socket.io] 🤝 プライベート合言葉ルーム参加: ${roomId} (参加者: ${playerName} / ${playerId}, 合計: ${room.players.length}人)`)

    io.to(roomId).emit('room_joined', {
      roomId,
      players: room.players,
      playerStates: clonePlayerStatesForSync(room, undefined, false, now),
    })
  })

  // ホストによるゲーム開始操作 (プライベートマッチ用、2人以上)
  socket.on('start_private_game', (data: { roomId: string; playerId?: string }) => {
    const { roomId, playerId } = data || {}
    const { room, pState } = findRoomAndPlayer(socket, roomId, playerId)

    if (!room) {
      socket.emit('room_error', { message: '部屋が見つかりません。' })
      return
    }

    if (pState) {
      rebindSocketToPlayer(socket, room, pState, undefined, 'start_private_game')
    }

    if (room.gameState !== 'waiting') {
      console.log(`[Repair] 🛠️ フェーズ不一致修復 [${room.id}] event=start_private_game currentPhase=${room.gameState}`)
      sendRoomSync(socket, room, pState?.playerId, 'phase_mismatch_repair')
      return
    }

    if (room.players.length < 2) {
      socket.emit('room_error', { message: '対戦を開始するには少なくとも2人必要です。' })
      return
    }

    transitionRoomPhase(room, 'deciding_turn', 'private_host_started')

    io.to(room.id).emit('match_found', {
      roomId: room.id,
      gameState: room.gameState,
      players: room.players,
      maxPlayers: room.maxPlayers,
      playerStates: clonePlayerStatesForSync(room, undefined, false),
    })
  })

  // Single Source of Truth 完全同期イベント (request_room_sync)
  socket.on(
    'request_room_sync',
    (data?: { roomId?: string; playerId?: string; playerName?: string; reason?: string }) => {
      const { roomId, playerId, playerName, reason } = data || {}
      const { room, pState } = findRoomAndPlayer(socket, roomId, playerId)

      if (!room || !pState) {
        console.log(
          `[Sync] ❌ room_sync 失敗: roomId=${roomId || '-'} playerId=${playerId || '-'} reason=${reason || '-'}`
        )
        socket.emit('room_sync_not_found', {
          roomId,
          message: '部屋が存在しないか、有効期限が切れています。',
        })
        return
      }

      rebindSocketToPlayer(socket, room, pState, playerName, reason || 'request_room_sync')

      // 期限切れの切断プレイヤーが残っていたら即座にタイムアウト確定する（取りこぼし防止）
      const now = Date.now()
      Array.from(room.disconnectDeadlines.entries()).forEach(([dPlayerId, deadline]) => {
        if (dPlayerId !== pState.playerId && deadline <= now) {
          handlePlayerDisconnectTimeout(room.id, dPlayerId)
        }
      })

      // 念のため取りこぼしによる未遷移がないかチェック
      if (room.gameState === 'deciding_turn') {
        checkAndFinalizeTurnPreference(room)
      } else if (room.gameState === 'playing') {
        checkAndResolveTurn(room)
      }

      sendRoomSync(socket, room, pState.playerId, reason || 'request_room_sync')
    }
  )

  // リロード後の復帰リクエスト (rejoin_room)
  socket.on('rejoin_room', (data: { roomId?: string; playerId?: string; playerName?: string }) => {
    const { roomId, playerId, playerName } = data || {}
    const { room, pState } = findRoomAndPlayer(socket, roomId, playerId)

    if (room && pState) {
      rebindSocketToPlayer(socket, room, pState, playerName, 'rejoin_room')

      if (room.gameState === 'deciding_turn') {
        checkAndFinalizeTurnPreference(room)
      } else if (room.gameState === 'playing') {
        checkAndResolveTurn(room)
      }

      const payload = buildRoomSyncPayload(room, pState.playerId, 'rejoin_room')
      console.log(
        `[Reconnect] ✅ rejoin_success [${room.id}] player=${pState.playerId} phase=${room.gameState} turn=${room.turnNumber}`
      )
      socket.emit('rejoin_success', payload)
    } else {
      console.log(`[Reconnect] ❌ リロード復帰失敗: roomId=${roomId || '-'} playerId=${playerId || '-'}`)
      socket.emit('rejoin_failed', {
        message: '部屋が存在しないか、有効期限が切れています。',
      })
    }
  })

  // 希望順位提出 (1〜N番手)
  socket.on(
    'submit_turn_preference',
    (data: { roomId?: string; playerId?: string; preference: number }) => {
      const { preference } = data || {}
      const { room, pState } = findRoomAndPlayer(socket, data?.roomId, data?.playerId)

      if (!room) {
        socket.emit('room_sync_not_found', {
          roomId: data?.roomId,
          message: '部屋が存在しないか、有効期限が切れています。',
        })
        return
      }

      if (pState) {
        rebindSocketToPlayer(socket, room, pState, undefined, 'submit_turn_preference')
      }

      // フェーズ不一致時は黙殺せず最新ルーム状態を返して自動修復
      if (room.gameState !== 'deciding_turn') {
        console.log(
          `[Repair] 🛠️ フェーズ不一致修復 [${room.id}] event=submit_turn_preference currentPhase=${room.gameState} player=${pState?.playerId || socket.id}`
        )
        sendRoomSync(socket, room, pState?.playerId, 'phase_mismatch_repair')
        return
      }

      if (!pState || pState.status !== 'active') {
        sendRoomSync(socket, room, pState?.playerId, 'inactive_player_sync')
        return
      }

      // 重複送信時は遷移チェックを行い、未遷移なら現在状態を返す
      if (pState.preference !== null) {
        const transitioned = checkAndFinalizeTurnPreference(room)
        if (!transitioned) {
          sendRoomSync(socket, room, pState.playerId, 'duplicate_preference')
        }
        return
      }

      const numPlayers = Math.max(2, room.players.length)
      const normalizedPref =
        typeof preference === 'number' && preference >= 1 && preference <= numPlayers ? preference : 1

      pState.preference = normalizedPref
      room.lastActivityAt = Date.now()
      console.log(`[Phase] 🗳️ 希望順位受理 [${room.id}] (${pState.playerName}): ${normalizedPref}`)

      const transitioned = checkAndFinalizeTurnPreference(room)
      if (!transitioned) {
        sendRoomSync(socket, room, pState.playerId, 'preference_accepted')
      }
    }
  )

  // アクション提出 (指上げ & 予想コール)
  socket.on(
    'submit_action',
    (data: {
      roomId?: string
      playerId?: string
      action: HandAction
      call: number | null
    }) => {
      const { action, call } = data || {}
      const { room, pState } = findRoomAndPlayer(socket, data?.roomId, data?.playerId)

      if (!room) {
        socket.emit('room_sync_not_found', {
          roomId: data?.roomId,
          message: '部屋が存在しないか、有効期限が切れています。',
        })
        return
      }

      if (pState) {
        rebindSocketToPlayer(socket, room, pState, undefined, 'submit_action')
      }

      // フェーズ不一致時は黙殺せず最新ルーム状態を返して自動修復
      if (room.gameState !== 'playing') {
        console.log(
          `[Repair] 🛠️ フェーズ不一致修復 [${room.id}] event=submit_action currentPhase=${room.gameState} player=${pState?.playerId || socket.id}`
        )
        sendRoomSync(socket, room, pState?.playerId, 'phase_mismatch_repair')
        return
      }

      if (!pState || pState.status !== 'active') {
        sendRoomSync(socket, room, pState?.playerId, 'inactive_player_sync')
        return
      }

      // 重複送信時は取りこぼし解決チェック＋状態返却
      if (pState.selectedAction !== null) {
        const resolved = checkAndResolveTurn(room)
        if (!resolved) {
          sendRoomSync(socket, room, pState.playerId, 'duplicate_action')
        }
        return
      }

      // 無効な指指定も修復同期を返却
      if (
        (action === 'left' && !pState.hands.left) ||
        (action === 'right' && !pState.hands.right) ||
        (action === 'both' && (!pState.hands.left || !pState.hands.right))
      ) {
        console.log(
          `[Repair] 🛠️ 無効な指選択を拒否し再同期 [${room.id}] player=${pState.playerId} action=${action} hands=${JSON.stringify(pState.hands)}`
        )
        socket.emit('action_error', { message: '選択した指はすでにありません。画面を最新状態に同期しました。' })
        sendRoomSync(socket, room, pState.playerId, 'invalid_hand_repair')
        return
      }

      const currentParentId = room.turnOrder[room.currentTurnIndex] || room.currentTurnPlayerId
      const isAttacker = pState.playerId === currentParentId
      let validatedCall: number | null = null

      if (isAttacker) {
        let totalActiveFingers = 0
        room.playerStates.forEach((ps) => {
          if (ps.status === 'active') {
            totalActiveFingers += getHandCount(ps.hands)
          }
        })

        if (typeof call !== 'number' || call < 0 || call > totalActiveFingers) {
          socket.emit('action_error', { message: `予想コール数は 0〜${totalActiveFingers} の間で指定してください。` })
          sendRoomSync(socket, room, pState.playerId, 'invalid_call_repair')
          return
        }
        validatedCall = call
      }

      pState.selectedAction = action
      pState.selectedCall = validatedCall
      room.lastActivityAt = Date.now()

      console.log(
        `[Phase] 📩 アクション受理 [${room.id}] turn=${room.turnNumber} (${pState.playerName}): action=${action}, call=${validatedCall}`
      )

      socket.to(room.id).emit('opponent_ready', { playerId: pState.playerId })

      const resolved = checkAndResolveTurn(room)
      if (!resolved) {
        sendRoomSync(socket, room, pState.playerId, 'action_accepted')
      }
    }
  )

  // リマッチ（連戦）リクエスト
  socket.on('request_rematch', (data: { roomId?: string; playerId?: string }) => {
    const { room, pState } = findRoomAndPlayer(socket, data?.roomId, data?.playerId)

    if (!room) {
      socket.emit('room_sync_not_found', {
        roomId: data?.roomId,
        message: '部屋が存在しないか、有効期限が切れています。',
      })
      return
    }

    if (pState) {
      rebindSocketToPlayer(socket, room, pState, undefined, 'request_rematch')
    }

    if (room.gameState !== 'game_over') {
      console.log(
        `[Repair] 🛠️ フェーズ不一致修復 [${room.id}] event=request_rematch currentPhase=${room.gameState} player=${pState?.playerId || socket.id}`
      )
      sendRoomSync(socket, room, pState?.playerId, 'phase_mismatch_repair')
      return
    }

    const targetPlayerId = pState?.playerId || data?.playerId
    if (!targetPlayerId) return

    room.rematchRequests.add(targetPlayerId)
    room.lastActivityAt = Date.now()
    console.log(
      `[Phase] 🔄 リマッチ希望 [${room.id}] (${targetPlayerId}). 合計: ${room.rematchRequests.size}/${room.players.length}`
    )

    if (room.rematchRequests.size >= room.players.length && room.players.length >= 2) {
      room.rematchRequests.clear()
      room.rankings = []
      room.matchSaved = false
      clearRoomTimers(room)

      room.turnOrder = [...room.players].sort(() => Math.random() - 0.5)
      room.currentTurnIndex = 0
      room.currentTurnPlayerId = room.turnOrder[0] || ''
      room.turnNumber = 1

      room.playerStates.forEach((ps) => {
        ps.hands = { left: true, right: true }
        ps.selectedAction = null
        ps.selectedCall = null
        ps.preference = null
        ps.status = 'active'
        ps.callsMade = 0
        ps.callsHit = 0
      })

      transitionRoomPhase(room, 'playing', 'rematch_started')

      const now = Date.now()
      io.to(room.id).emit('game_start', {
        roomId: room.id,
        gameState: room.gameState,
        currentTurnPlayerId: room.currentTurnPlayerId,
        turnOrder: room.turnOrder,
        turnNumber: room.turnNumber,
        players: clonePlayerStatesForSync(room, undefined, false, now),
        disconnectedPlayers: [],
        scores: getScoresObject(room.scores),
        serverTime: now,
      })
    } else {
      socket.to(room.id).emit('rematch_waiting', { requesterPlayerId: targetPlayerId })
      sendRoomSync(socket, room, targetPlayerId, 'rematch_requested')
    }
  })

  // 降参リクエスト (deciding_turn / playing 中)
  socket.on('surrender_match', (data?: { roomId?: string; playerId?: string }) => {
    const { room, pState } = findRoomAndPlayer(socket, data?.roomId, data?.playerId)

    if (!room || !pState) {
      socket.emit('surrender_confirmed', {
        roomId: data?.roomId || '',
        playerId: data?.playerId || '',
        message: '部屋はすでに終了しています。',
      })
      return
    }

    if (room.gameState === 'game_over') {
      sendRoomSync(socket, room, pState.playerId, 'phase_mismatch_repair')
      return
    }

    if (room.gameState === 'waiting' || pState.status !== 'active') {
      socket.leave(room.id)
      socket.emit('surrender_confirmed', {
        roomId: room.id,
        playerId: pState.playerId,
        message: '対戦から退出しました。',
      })
      return
    }

    // 最新のソケットを確実にルームへ参加させたうえで即座に降参処理（2人戦なら game_over_result が届く）
    pState.socketId = socket.id
    if (!socket.rooms.has(room.id)) {
      socket.join(room.id)
    }

    eliminatePlayerFromMatch(room.id, pState.playerId, 'surrendered', socket)
  })

  // 切断時の処理
  socket.on('disconnect', (reason) => {
    console.log(`[Socket.io] 🔴 クライアントが切断しました: ${socket.id} (理由: ${reason})`)
    leaveAllRooms(socket.id, false)
  })
})

// 5. サーバー起動
server.listen(PORT, () => {
  console.log(`=================================`)
  console.log(`🚀 2〜4人対応サーバー起動完了!`)
  console.log(`📡 URL: http://localhost:${PORT}`)
  console.log(`🔒 CORS許可オリジン: ${allowedOrigins.join(', ')}`)
  console.log(`=================================`)
})
