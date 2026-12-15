import express, { Request, Response } from 'express'
import http from 'http'
import { Server, Socket } from 'socket.io'
import cors from 'cors'
import helmet from 'helmet'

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
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true,
  })
)

// Bodyパーサー設定
app.use(express.json())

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
}

interface SyncedPlayerState extends PlayerState {
  hasSubmittedAction: boolean
  hasSubmittedPreference: boolean
}

interface RankEntry {
  playerId: string
  playerName: string
  rank: number
  reason: 'finished' | 'dropped'
}

interface QueueEntry {
  socketId: string
  playerId: string
  playerName: string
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
  disconnectTimers: Map<string, NodeJS.Timeout> // Key: playerId
  preferenceStartTimer?: NodeJS.Timeout
  privateHostId?: string
}

const rooms = new Map<string, Room>()

// ランダムマッチキュー
const queue1v1: QueueEntry[] = []
const queue4p: QueueEntry[] = []

// 定期クリーナーの設定 (5分ごと)
const CLEANUP_INTERVAL = 5 * 60 * 1000
const WAITING_MAX_AGE = 30 * 60 * 1000
const INACTIVE_MAX_AGE = 60 * 60 * 1000

function clearRoomTimers(room: Room) {
  room.disconnectTimers.forEach((timer) => clearTimeout(timer))
  room.disconnectTimers.clear()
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

// PlayerState配列のディープコピー（送信前の参照破壊防止）
function clonePlayerStates(playerStates: Map<string, PlayerState>): PlayerState[] {
  return Array.from(playerStates.values()).map((ps) => ({
    ...ps,
    hands: { ...ps.hands },
  }))
}

// 同期用 PlayerState 配列（他プレイヤーの未公開アクションを伏せつつ提出済みフラグを付与）
function clonePlayerStatesForSync(
  playerStates: Map<string, PlayerState>,
  viewerPlayerId?: string,
  revealActions = false
): SyncedPlayerState[] {
  return Array.from(playerStates.values()).map((ps) => {
    const canSeeSecret = revealActions || (viewerPlayerId !== undefined && ps.playerId === viewerPlayerId)
    return {
      ...ps,
      hands: { ...ps.hands },
      selectedAction: canSeeSecret ? ps.selectedAction : null,
      selectedCall: canSeeSecret ? ps.selectedCall : null,
      hasSubmittedAction: ps.selectedAction !== null,
      hasSubmittedPreference: ps.preference !== null,
    }
  })
}

// Single Source of Truth 同期ペイロードを構築
function buildRoomSyncPayload(room: Room, viewerPlayerId?: string, syncReason = 'sync') {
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
    playerStates: clonePlayerStatesForSync(room.playerStates, viewerPlayerId, false),
    readyPlayerIds,
    preferenceSubmittedPlayerIds,
    rematchRequestedPlayerIds: Array.from(room.rematchRequests),
    scores: getScoresObject(room.scores),
    rankings: room.rankings.map((r) => ({ ...r })),
    serverTime: Date.now(),
    syncReason,
  }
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
      playerStates: clonePlayerStatesForSync(room.playerStates, undefined, false),
      readyPlayerIds,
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
    disconnectTimers: new Map(),
  }

  rooms.set(roomId, room)

  entries.forEach((entry) => {
    const socket = io.sockets.sockets.get(entry.socketId)
    if (socket) {
      socket.join(roomId)
    }
  })

  console.log(`[Phase] 🎲 ランダムマッチ成立 [${mode}]: ルーム ${roomId}, phase=deciding_turn, 参加者: ${players.join(', ')}`)

  io.to(roomId).emit('match_found', {
    roomId,
    gameState: room.gameState,
    players,
    maxPlayers,
    playerStates: clonePlayerStatesForSync(playerStates, undefined, false),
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

  io.to(room.id).emit('turn_preference_result', {
    roomId: room.id,
    gameState: room.gameState,
    turnOrder: room.turnOrder,
    firstPlayerId: room.currentTurnPlayerId,
    currentTurnPlayerId: room.currentTurnPlayerId,
    turnNumber: room.turnNumber,
    playerStates: clonePlayerStatesForSync(room.playerStates, undefined, false),
    scores: getScoresObject(room.scores),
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
      // 既にアクション提出済みの人がいる場合はリセットさせず room_sync で最新状態を揃える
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
        io.to(currentRoom.id).emit('game_start', {
          roomId: currentRoom.id,
          gameState: currentRoom.gameState,
          currentTurnPlayerId: currentRoom.currentTurnPlayerId,
          turnOrder: currentRoom.turnOrder,
          turnNumber: currentRoom.turnNumber,
          players: clonePlayerStatesForSync(currentRoom.playerStates, undefined, false),
          scores: getScoresObject(currentRoom.scores),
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

  if (isMatch) {
    if (attackerState.hands.left) attackerState.hands.left = false
    else if (attackerState.hands.right) attackerState.hands.right = false

    if (getHandCount(attackerState.hands) === 0) {
      attackerState.status = 'finished'
      newlyFinishedPlayerId = attackerId
      const rank = room.rankings.length + 1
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
      room.rankings.push({
        playerId: lastPlayerId,
        playerName: lastState.playerName,
        rank: room.rankings.length + 1,
        reason: 'finished',
      })
    }
    const firstRanker = room.rankings.find((r) => r.rank === 1)
    if (firstRanker) {
      const currentScore = room.scores.get(firstRanker.playerId) || 0
      room.scores.set(firstRanker.playerId, currentScore + 1)
    }
    room.turnNumber += 1
    transitionRoomPhase(room, 'game_over', 'match_finished')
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
  }

  // ディープコピー作成後にサーバー内部状態をリセット
  room.playerStates.forEach((ps) => {
    ps.selectedAction = null
    ps.selectedCall = null
  })

  io.to(room.id).emit('turn_result', turnResultPayload)
  return true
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

        room.players = room.players.filter((id) => id !== targetPlayerId)
        room.turnOrder = room.turnOrder.filter((id) => id !== targetPlayerId)
        room.playerStates.delete(targetPlayerId)
        room.rematchRequests.delete(targetPlayerId)

        io.to(roomId).emit('opponent_left', {
          playerId: targetPlayerId,
          playerName: pName,
          message: `${pName} が退出しました。`,
          players: room.players,
          playerStates: clonePlayerStatesForSync(room.playerStates, undefined, false),
        })

        if (room.players.length === 0) {
          clearRoomTimers(room)
          rooms.delete(roomId)
          console.log(`[Socket.io] 🧹 空のルームを削除しました: ${roomId}`)
        }
      } else {
        // ゲーム中の切断 (20秒猶予)
        console.log(
          `[Reconnect] ⏳ 一時切断 [${roomId}] ${pName}(${targetPlayerId}) phase=${room.gameState} 20秒猶予開始`
        )

        io.to(roomId).emit('opponent_reconnecting', {
          playerId: targetPlayerId,
          playerName: pName,
          message: `${pName} が切断しました。復帰を待っています（最大20秒）...`,
        })

        const tId = targetPlayerId
        if (!room.disconnectTimers.has(tId)) {
          const timer = setTimeout(() => {
            room.disconnectTimers.delete(tId)
            const currentRoom = rooms.get(roomId)
            if (!currentRoom) return
            const latestState = currentRoom.playerStates.get(tId)
            if (!latestState || latestState.isOnline || latestState.status !== 'active') return

            console.log(`[Reconnect] ⏰ 20秒経過・タイムアウト脱落 [${roomId}] ${pName}(${tId})`)

            latestState.status = 'dropped'
            currentRoom.rankings.push({
              playerId: tId,
              playerName: pName,
              rank: 999,
              reason: 'dropped',
            })

            const active = getActivePlayers(currentRoom)
            if (active.length <= 1) {
              if (active.length === 1) {
                const survivorId = active[0]
                const survivorState = currentRoom.playerStates.get(survivorId)
                currentRoom.rankings.unshift({
                  playerId: survivorId,
                  playerName: survivorState?.playerName || 'プレイヤー',
                  rank: 1,
                  reason: 'finished',
                })
              }
              currentRoom.rankings.forEach((r, idx) => {
                r.rank = idx + 1
              })
              transitionRoomPhase(currentRoom, 'game_over', 'player_dropped_timeout')

              io.to(roomId).emit('game_over_result', {
                rankings: currentRoom.rankings.map((r) => ({ ...r })),
                scores: getScoresObject(currentRoom.scores),
                message: `${pName} が脱落したため試合が終了しました。`,
              })
            } else {
              if (currentRoom.turnOrder[currentRoom.currentTurnIndex] === tId) {
                currentRoom.currentTurnPlayerId = getNextTurnPlayerId(currentRoom)
              }
              io.to(roomId).emit('player_dropped', {
                playerId: tId,
                playerName: pName,
                message: `${pName} がタイムアウトにより脱落しました。`,
                playerStates: clonePlayerStatesForSync(currentRoom.playerStates, undefined, false),
                currentTurnPlayerId: currentRoom.currentTurnPlayerId,
              })

              // 脱落により残りのアクティブプレイヤー全員の入力が既に揃っていた場合のデッドロック防止
              if (currentRoom.gameState === 'deciding_turn') {
                checkAndFinalizeTurnPreference(currentRoom)
              } else if (currentRoom.gameState === 'playing') {
                checkAndResolveTurn(currentRoom)
              }
            }
          }, 20000)

          room.disconnectTimers.set(tId, timer)
        }
      }
    }
  })
}

// 4. Socket.io 接続イベント
io.on('connection', (socket) => {
  console.log(`[Socket.io] 🟢 クライアントが接続しました: ${socket.id}`)

  // キュー参加 (1v1)
  socket.on('join_queue_1v1', (data?: { playerId?: string; playerName?: string }) => {
    leaveAllRooms(socket.id, true)
    const playerId = data?.playerId || 'p_' + socket.id.substring(0, 6)
    const playerName = sanitizePlayerName(data?.playerName)

    if (!queue1v1.some((e) => e.socketId === socket.id)) {
      queue1v1.push({ socketId: socket.id, playerId, playerName })
      console.log(`[Socket.io] 👥 1v1キュー追加: ${playerName} (${playerId}) (現在待ち: ${queue1v1.length}人)`)
    }
    broadcastQueueStatus('random_1v1', queue1v1.length, 2)
    checkQueue()
  })

  // キュー参加 (4p)
  socket.on('join_queue_4p', (data?: { playerId?: string; playerName?: string }) => {
    leaveAllRooms(socket.id, true)
    const playerId = data?.playerId || 'p_' + socket.id.substring(0, 6)
    const playerName = sanitizePlayerName(data?.playerName)

    if (!queue4p.some((e) => e.socketId === socket.id)) {
      queue4p.push({ socketId: socket.id, playerId, playerName })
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
    leaveAllRooms(socket.id, true)

    const playerId = data?.playerId || 'p_' + socket.id.substring(0, 6)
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
          },
        ],
      ]),
      rematchRequests: new Set(),
      scores: new Map([[playerId, 0]]),
      rankings: [],
      disconnectTimers: new Map(),
      privateHostId: playerId,
    }

    rooms.set(roomId, room)
    socket.join(roomId)
    console.log(`[Socket.io] 🏠 プライベート合言葉ルーム作成: ${roomId} (ホスト: ${playerName} / ${playerId})`)

    socket.emit('room_created', {
      roomId,
      players: room.players,
      playerStates: clonePlayerStatesForSync(room.playerStates, playerId, false),
    })
  })

  // プライベート合言葉ルーム参加 (2〜4人)
  socket.on('join_room', (data: { roomId?: string; playerId?: string; playerName?: string } | string) => {
    const roomId = typeof data === 'string' ? data : data?.roomId
    const playerId = typeof data === 'string' ? 'p_' + socket.id.substring(0, 6) : data?.playerId || 'p_' + socket.id
    const playerName = typeof data === 'string' ? 'プレイヤー' : sanitizePlayerName(data?.playerName)

    if (!roomId) {
      socket.emit('room_error', { message: '合言葉を入力してください。' })
      return
    }

    const room = rooms.get(roomId)
    if (!room) {
      socket.emit('room_error', { message: '指定された合言葉の部屋が存在しません。' })
      return
    }

    // すでにこの部屋の参加者だった場合は、進行中でも安全に再同期へ誘導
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

    // すでに別ルームにいた場合のみ離脱（同じ部屋への再参加で自分を消さないようにチェック）
    const alreadyInThisRoom = room.players.includes(playerId)
    if (!alreadyInThisRoom) {
      leaveAllRooms(socket.id, true)
      room.players.push(playerId)
    }

    room.lastActivityAt = Date.now()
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
    })
    if (!room.scores.has(playerId)) {
      room.scores.set(playerId, 0)
    }

    console.log(`[Socket.io] 🤝 プライベート合言葉ルーム参加: ${roomId} (参加者: ${playerName} / ${playerId}, 合計: ${room.players.length}人)`)

    io.to(roomId).emit('room_joined', {
      roomId,
      players: room.players,
      playerStates: clonePlayerStatesForSync(room.playerStates, undefined, false),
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
      playerStates: clonePlayerStatesForSync(room.playerStates, undefined, false),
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
      if (room.preferenceStartTimer) {
        clearTimeout(room.preferenceStartTimer)
        room.preferenceStartTimer = undefined
      }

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
      })

      transitionRoomPhase(room, 'playing', 'rematch_started')

      io.to(room.id).emit('game_start', {
        roomId: room.id,
        gameState: room.gameState,
        currentTurnPlayerId: room.currentTurnPlayerId,
        turnOrder: room.turnOrder,
        turnNumber: room.turnNumber,
        players: clonePlayerStatesForSync(room.playerStates, undefined, false),
        scores: getScoresObject(room.scores),
      })
    } else {
      socket.to(room.id).emit('rematch_waiting', { requesterPlayerId: targetPlayerId })
      sendRoomSync(socket, room, targetPlayerId, 'rematch_requested')
    }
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
