import express, { Request, Response } from 'express'
import http from 'http'
import { Server } from 'socket.io'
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

interface PlayerState {
  playerId: string
  socketId: string
  hands: { left: boolean; right: boolean }
  selectedAction: 'none' | 'left' | 'right' | 'both' | null
  selectedCall: number | null
  preference: number | null // 1〜Nの希望順位
  status: PlayerStatus
  isOnline: boolean
}

interface RankEntry {
  playerId: string
  rank: number
  reason: 'finished' | 'dropped'
}

interface Room {
  id: string
  mode: GameMode
  maxPlayers: number
  players: string[] // playerIdの配列
  turnOrder: string[] // 確定した順番 (playerIdの配列)
  currentTurnIndex: number // 現在の親の turnOrder インデックス
  currentTurnPlayerId: string // 現在の親プレイヤーID
  createdAt: Date
  lastActivityAt: number
  gameState: GameState
  playerStates: Map<string, PlayerState> // Key: playerId
  rematchRequests: Set<string> // Set of playerId
  scores: Map<string, number> // Key: playerId
  rankings: RankEntry[]
  disconnectTimers: Map<string, NodeJS.Timeout> // Key: playerId
  privateHostId?: string
}

const rooms = new Map<string, Room>()

// ランダムマッチキュー (socketIdの配列)
const queue1v1: string[] = []
const queue4p: string[] = []

// 定期クリーナーの設定 (5分ごと)
const CLEANUP_INTERVAL = 5 * 60 * 1000
const WAITING_MAX_AGE = 30 * 60 * 1000
const INACTIVE_MAX_AGE = 60 * 60 * 1000

setInterval(() => {
  const now = Date.now()
  rooms.forEach((room, roomId) => {
    const isWaitingExpired = room.gameState === 'waiting' && now - room.createdAt.getTime() > WAITING_MAX_AGE
    const isInactiveExpired = now - room.lastActivityAt > INACTIVE_MAX_AGE

    if (isWaitingExpired || isInactiveExpired) {
      room.disconnectTimers.forEach((timer) => clearTimeout(timer))
      rooms.delete(roomId)
      console.log(
        `[Cleaner] 🧹 放置ルームを自動削除しました: ${roomId} (理由: ${
          isWaitingExpired ? '30分待機放置' : '60分操作放置'
        })`
      )
    }
  })
}, CLEANUP_INTERVAL)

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

// キューのステータスを通知
function broadcastQueueStatus(mode: 'random_1v1' | 'random_4p', current: number, target: number) {
  const queue = mode === 'random_1v1' ? queue1v1 : queue4p
  queue.forEach((sId) => {
    const socket = io.sockets.sockets.get(sId)
    if (socket) {
      socket.emit('queue_status', { current, target, mode })
    }
  })
}

// キューからソケットを除外
function removeFromQueues(socketId: string) {
  const idx1 = queue1v1.indexOf(socketId)
  if (idx1 !== -1) {
    queue1v1.splice(idx1, 1)
    broadcastQueueStatus('random_1v1', queue1v1.length, 2)
  }
  const idx4 = queue4p.indexOf(socketId)
  if (idx4 !== -1) {
    queue4p.splice(idx4, 1)
    broadcastQueueStatus('random_4p', queue4p.length, 4)
  }
}

// ランダムマッチルーム生成
function createRandomRoom(socketIds: string[], mode: GameMode, maxPlayers: number) {
  const roomId = generateRoomId()
  const now = Date.now()
  const players: string[] = []
  const playerStates = new Map<string, PlayerState>()
  const scores = new Map<string, number>()

  socketIds.forEach((sId, index) => {
    const playerId = `p_${sId.substring(0, 6)}_${index}`
    players.push(playerId)
    playerStates.set(playerId, {
      playerId,
      socketId: sId,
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
    createdAt: new Date(),
    lastActivityAt: now,
    gameState: 'deciding_turn',
    playerStates,
    rematchRequests: new Set(),
    scores,
    rankings: [],
    disconnectTimers: new Map(),
  }

  rooms.set(roomId, room)

  socketIds.forEach((sId) => {
    const socket = io.sockets.sockets.get(sId)
    if (socket) {
      socket.join(roomId)
    }
  })

  console.log(`[Socket.io] 🎲 ランダムマッチ成立 [${mode}]: ルーム ${roomId}, 参加者: ${players.join(', ')}`)

  io.to(roomId).emit('match_found', {
    roomId,
    players,
    maxPlayers,
    playerStates: Array.from(playerStates.values()),
  })
}

// キューチェック
function checkQueue() {
  while (queue1v1.length >= 2) {
    const s1 = queue1v1.shift()!
    const s2 = queue1v1.shift()!
    createRandomRoom([s1, s2], 'random_1v1', 2)
  }
  while (queue4p.length >= 4) {
    const s1 = queue4p.shift()!
    const s2 = queue4p.shift()!
    const s3 = queue4p.shift()!
    const s4 = queue4p.shift()!
    createRandomRoom([s1, s2, s3, s4], 'random_4p', 4)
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
      pState.isOnline = false
      room.lastActivityAt = Date.now()

      if (explicitLeave || room.gameState === 'waiting' || room.gameState === 'game_over') {
        room.players = room.players.filter((id) => id !== targetPlayerId)
        room.turnOrder = room.turnOrder.filter((id) => id !== targetPlayerId)
        room.playerStates.delete(targetPlayerId)
        room.rematchRequests.delete(targetPlayerId)

        io.to(roomId).emit('opponent_left', {
          playerId: targetPlayerId,
          message: 'プレイヤーが退出しました。',
          players: room.players,
          playerStates: Array.from(room.playerStates.values()),
        })

        if (room.players.length === 0) {
          const timer = room.disconnectTimers.get(targetPlayerId!)
          if (timer) clearTimeout(timer)
          rooms.delete(roomId)
          console.log(`[Socket.io] 🧹 空のルームを削除しました: ${roomId}`)
        }
      } else {
        // ゲーム中の切断 (20秒猶予)
        console.log(`[Socket.io] ⏳ プレイヤー ${targetPlayerId} が一時切断。20秒間の猶予タイマーを開始します [${roomId}]`)

        io.to(roomId).emit('opponent_reconnecting', {
          playerId: targetPlayerId,
          message: `プレイヤー ${targetPlayerId} が切断しました。復帰を待っています（最大20秒）...`,
        })

        const tId = targetPlayerId
        if (!room.disconnectTimers.has(tId)) {
          const timer = setTimeout(() => {
            console.log(`[Socket.io] ⏰ 20秒経過: プレイヤー ${tId} は復帰しませんでした [${roomId}]`)
            room.disconnectTimers.delete(tId)

            pState.status = 'dropped'
            room.rankings.push({
              playerId: tId,
              rank: 999,
              reason: 'dropped',
            })

            const active = getActivePlayers(room)
            if (active.length <= 1) {
              if (active.length === 1) {
                room.rankings.unshift({
                  playerId: active[0],
                  rank: 1,
                  reason: 'finished',
                })
              }
              room.rankings.forEach((r, idx) => {
                r.rank = idx + 1
              })
              room.gameState = 'game_over'

              io.to(roomId).emit('game_over_result', {
                rankings: room.rankings,
                scores: getScoresObject(room.scores),
                message: 'プレイヤーが脱落したため試合が終了しました。',
              })
            } else {
              if (room.turnOrder[room.currentTurnIndex] === tId) {
                room.currentTurnPlayerId = getNextTurnPlayerId(room)
              }
              io.to(roomId).emit('player_dropped', {
                playerId: tId,
                message: `プレイヤー ${tId} がタイムアウトにより脱落しました。`,
                playerStates: Array.from(room.playerStates.values()),
                currentTurnPlayerId: room.currentTurnPlayerId,
              })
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
  socket.on('join_queue_1v1', (_data: { playerId?: string }) => {
    leaveAllRooms(socket.id, true)
    if (!queue1v1.includes(socket.id)) {
      queue1v1.push(socket.id)
      console.log(`[Socket.io] 👥 1v1キュー追加: ${socket.id} (現在待ち: ${queue1v1.length}人)`)
    }
    broadcastQueueStatus('random_1v1', queue1v1.length, 2)
    checkQueue()
  })

  // キュー参加 (4p)
  socket.on('join_queue_4p', (_data: { playerId?: string }) => {
    leaveAllRooms(socket.id, true)
    if (!queue4p.includes(socket.id)) {
      queue4p.push(socket.id)
      console.log(`[Socket.io] 👥 4pキュー追加: ${socket.id} (現在待ち: ${queue4p.length}人)`)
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

  // プライベートールーム作成
  socket.on('create_room', (data: { playerId?: string }) => {
    leaveAllRooms(socket.id, true)

    const playerId = data?.playerId || 'p_' + socket.id.substring(0, 6)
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
      createdAt: new Date(),
      lastActivityAt: now,
      gameState: 'waiting',
      playerStates: new Map([
        [
          playerId,
          {
            playerId,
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
    console.log(`[Socket.io] 🏠 プライベート合言葉ルーム作成: ${roomId} (ホスト: ${playerId})`)

    socket.emit('room_created', {
      roomId,
      players: room.players,
      playerStates: Array.from(room.playerStates.values()),
    })
  })

  // プライベート合言葉ルーム参加 (2〜4人)
  socket.on('join_room', (data: { roomId?: string; playerId?: string } | string) => {
    const roomId = typeof data === 'string' ? data : data?.roomId
    const playerId = typeof data === 'string' ? 'p_' + socket.id.substring(0, 6) : data?.playerId || 'p_' + socket.id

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
      socket.emit('room_error', { message: 'この部屋はすでにゲームが開始されています。' })
      return
    }

    if (room.players.length >= room.maxPlayers) {
      socket.emit('room_error', { message: 'この部屋はすでに満室（4人）です。' })
      return
    }

    leaveAllRooms(socket.id, true)

    room.players.push(playerId)
    room.lastActivityAt = Date.now()
    socket.join(roomId)

    room.playerStates.set(playerId, {
      playerId,
      socketId: socket.id,
      hands: { left: true, right: true },
      selectedAction: null,
      selectedCall: null,
      preference: null,
      status: 'active',
      isOnline: true,
    })
    room.scores.set(playerId, 0)

    console.log(`[Socket.io] 🤝 プライベート合言葉ルーム参加: ${roomId} (参加者: ${playerId}, 合計: ${room.players.length}人)`)

    io.to(roomId).emit('room_joined', {
      roomId,
      players: room.players,
      playerStates: Array.from(room.playerStates.values()),
    })
  })

  // ホストによるゲーム開始操作 (プライベートマッチ用、2人以上)
  socket.on('start_private_game', (data: { roomId: string }) => {
    const { roomId } = data
    const room = rooms.get(roomId)

    if (!room || room.gameState !== 'waiting') {
      socket.emit('room_error', { message: 'ゲームを開始できません。' })
      return
    }

    if (room.players.length < 2) {
      socket.emit('room_error', { message: '対戦を開始するには少なくとも2人必要です。' })
      return
    }

    room.gameState = 'deciding_turn'
    room.lastActivityAt = Date.now()

    console.log(`[Socket.io] 🚀 プライベートマッチ開始 [${roomId}] (参加人数: ${room.players.length}人)`)

    io.to(roomId).emit('match_found', {
      roomId,
      players: room.players,
      maxPlayers: room.maxPlayers,
      playerStates: Array.from(room.playerStates.values()),
    })
  })

  // リロード後の復帰リクエスト (rejoin_room)
  socket.on('rejoin_room', (data: { roomId: string; playerId: string }) => {
    const { roomId, playerId } = data
    const room = rooms.get(roomId)

    if (room && room.players.includes(playerId)) {
      console.log(`[Socket.io] 🔄 リロード復帰成功: ルーム ${roomId}, プレイヤー ${playerId}`)
      room.lastActivityAt = Date.now()

      const timer = room.disconnectTimers.get(playerId)
      if (timer) {
        clearTimeout(timer)
        room.disconnectTimers.delete(playerId)
      }

      socket.join(roomId)
      const pState = room.playerStates.get(playerId)
      if (pState) {
        pState.socketId = socket.id
        pState.isOnline = true
        if (pState.status === 'dropped') {
          pState.status = 'active'
          room.rankings = room.rankings.filter((r) => r.playerId !== playerId)
        }
      }

      socket.emit('rejoin_success', {
        roomId,
        gameState: room.gameState,
        currentTurnPlayerId: room.turnOrder[room.currentTurnIndex] || room.currentTurnPlayerId,
        turnOrder: room.turnOrder,
        playerStates: Array.from(room.playerStates.values()),
        scores: getScoresObject(room.scores),
        rankings: room.rankings,
      })

      socket.to(roomId).emit('opponent_reconnected', {
        playerId,
        message: `プレイヤー ${playerId} が再接続しました！`,
        playerStates: Array.from(room.playerStates.values()),
      })
    } else {
      console.log(`[Socket.io] ❌ リロード復帰失敗: ルーム ${roomId} は存在しません。`)
      socket.emit('rejoin_failed', {
        message: '部屋が存在しないか、有効期限が切れています。',
      })
    }
  })

  // 希望順位提出 (1〜N番手)
  socket.on(
    'submit_turn_preference',
    (data: { roomId?: string; playerId?: string; preference: number }) => {
      const { preference } = data
      let roomId = data?.roomId
      let playerId = data?.playerId

      let room = roomId ? rooms.get(roomId) : undefined
      if (!room) {
        for (const r of rooms.values()) {
          if (r.playerStates.has(playerId || '') || r.players.some((pId) => r.playerStates.get(pId)?.socketId === socket.id)) {
            room = r
            roomId = r.id
            break
          }
        }
      }

      if (!room || room.gameState !== 'deciding_turn') return

      room.lastActivityAt = Date.now()

      let pState = playerId ? room.playerStates.get(playerId) : undefined
      if (!pState) {
        room.playerStates.forEach((ps) => {
          if (ps.socketId === socket.id) pState = ps
        })
      }

      if (!pState || pState.preference !== null) return

      pState.preference = preference
      console.log(`[Socket.io] 🗳️ 希望順位受信 [${room.id}] (${pState.playerId}): ${preference}`)

      const allSubmitted = room.players.every((id) => {
        const state = room.playerStates.get(id)
        return state && state.preference !== null
      })

      if (allSubmitted) {
        console.log(`[Socket.io] 📊 全員の希望順位が揃ったため順番を確定します [${room.id}]`)

        const numPlayers = room.players.length
        const assignedOrder: string[] = new Array(numPlayers).fill('')
        const rankCounts = new Map<number, string[]>()

        room.players.forEach((pId) => {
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
        room.gameState = 'playing'
        room.currentTurnPlayerId = room.turnOrder[0]

        console.log(`[Socket.io] 🎯 順番確定 [${room.id}]: ${room.turnOrder.join(' -> ')} (先攻: ${room.currentTurnPlayerId})`)

        io.to(room.id).emit('turn_preference_result', {
          roomId: room.id,
          turnOrder: room.turnOrder,
          firstPlayerId: room.currentTurnPlayerId,
          playerStates: Array.from(room.playerStates.values()),
          scores: getScoresObject(room.scores),
        })

        setTimeout(() => {
          const currentRoom = rooms.get(room.id)
          if (currentRoom && currentRoom.gameState === 'playing') {
            io.to(room.id).emit('game_start', {
              roomId: room.id,
              currentTurnPlayerId: room.currentTurnPlayerId,
              turnOrder: room.turnOrder,
              players: Array.from(room.playerStates.values()),
              scores: getScoresObject(room.scores),
            })
          }
        }, 2000)
      }
    }
  )

  // アクション提出 (指上げ & 予想コール)
  socket.on(
    'submit_action',
    (data: {
      roomId?: string
      playerId?: string
      action: 'none' | 'left' | 'right' | 'both'
      call: number | null
    }) => {
      const { action, call } = data
      let roomId = data?.roomId
      let playerId = data?.playerId

      let room = roomId ? rooms.get(roomId) : undefined
      if (!room) {
        for (const r of rooms.values()) {
          if (r.players.some((pId) => r.playerStates.get(pId)?.socketId === socket.id)) {
            room = r
            roomId = r.id
            break
          }
        }
      }

      if (!room || room.gameState !== 'playing') return

      room.lastActivityAt = Date.now()

      let pState = playerId ? room.playerStates.get(playerId) : undefined
      if (!pState) {
        room.playerStates.forEach((ps) => {
          if (ps.socketId === socket.id) pState = ps
        })
      }

      if (!pState || pState.status !== 'active') return
      if (pState.selectedAction !== null) return

      if (action === 'left' && !pState.hands.left) return
      if (action === 'right' && !pState.hands.right) return
      if (action === 'both' && (!pState.hands.left || !pState.hands.right)) return

      const currentParentId = room.turnOrder[room.currentTurnIndex]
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
          return
        }
        validatedCall = call
      }

      pState.selectedAction = action
      pState.selectedCall = validatedCall

      console.log(`[Socket.io] 📩 アクション受理 [${room.id}] (${pState.playerId}): action=${action}, call=${validatedCall}`)

      socket.to(room.id).emit('opponent_ready', { playerId: pState.playerId })

      const activePlayers = getActivePlayers(room)
      const allSubmitted = activePlayers.every((id) => {
        const state = room.playerStates.get(id)
        return state && state.selectedAction !== null
      })

      if (allSubmitted) {
        const attackerId = room.turnOrder[room.currentTurnIndex]
        const attackerState = room.playerStates.get(attackerId)!

        let calculatedTotal = 0
        activePlayers.forEach((id) => {
          const st = room.playerStates.get(id)!
          if (st.selectedAction === 'both') calculatedTotal += 2
          else if (st.selectedAction === 'left' || st.selectedAction === 'right') calculatedTotal += 1
        })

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
              rank,
              reason: 'finished',
            })
            console.log(`[Socket.io] 🏆 プレイヤー上がり: ${attackerId} (順位: ${rank}位)`)
          }
        }

        const nextTurnPlayerId = getNextTurnPlayerId(room)
        room.currentTurnPlayerId = nextTurnPlayerId

        const remainingActive = getActivePlayers(room)
        let isGameOver = false

        if (remainingActive.length <= 1) {
          isGameOver = true
          room.gameState = 'game_over'
          if (remainingActive.length === 1) {
            const lastPlayerId = remainingActive[0]
            const lastState = room.playerStates.get(lastPlayerId)!
            lastState.status = 'finished'
            room.rankings.push({
              playerId: lastPlayerId,
              rank: room.rankings.length + 1,
              reason: 'finished',
            })
          }
          const firstRanker = room.rankings.find((r) => r.rank === 1)
          if (firstRanker) {
            const currentScore = room.scores.get(firstRanker.playerId) || 0
            room.scores.set(firstRanker.playerId, currentScore + 1)
          }
        }

        const turnResultPayload = {
          currentCall: attackerState.selectedCall,
          attackerPlayerId: attackerId,
          attackerAction: attackerState.selectedAction,
          calculatedTotal,
          isMatch,
          newlyFinishedPlayerId,
          nextTurnPlayerId,
          playerStates: Array.from(room.playerStates.values()),
          scores: getScoresObject(room.scores),
          rankings: room.rankings,
          isGameOver,
        }

        room.playerStates.forEach((ps) => {
          ps.selectedAction = null
          ps.selectedCall = null
        })

        io.to(room.id).emit('turn_result', turnResultPayload)
      }
    }
  )

  // リマッチ（連戦）リクエスト
  socket.on('request_rematch', (data: { roomId?: string; playerId?: string }) => {
    let roomId = data?.roomId
    let playerId = data?.playerId

    let room = roomId ? rooms.get(roomId) : undefined
    if (!room) {
      for (const r of rooms.values()) {
        if (r.players.some((pId) => r.playerStates.get(pId)?.socketId === socket.id)) {
          room = r
          roomId = r.id
          break
        }
      }
    }

    if (!room || room.gameState !== 'game_over') return

    let targetPlayerId = playerId
    if (!targetPlayerId) {
      room.playerStates.forEach((ps, pId) => {
        if (ps.socketId === socket.id) targetPlayerId = pId
      })
    }

    if (!targetPlayerId) return

    room.rematchRequests.add(targetPlayerId)
    console.log(`[Socket.io] 🔄 リマッチ希望 [${room.id}] (${targetPlayerId}). 合計: ${room.rematchRequests.size}/${room.players.length}`)

    if (room.rematchRequests.size >= room.players.length || (room.players.length === 2 && room.rematchRequests.size >= 2)) {
      room.rematchRequests.clear()
      room.gameState = 'playing'
      room.rankings = []

      room.turnOrder.sort(() => Math.random() - 0.5)
      room.currentTurnIndex = 0
      room.currentTurnPlayerId = room.turnOrder[0]

      room.playerStates.forEach((pState) => {
        pState.hands = { left: true, right: true }
        pState.selectedAction = null
        pState.selectedCall = null
        pState.status = 'active'
      })

      console.log(`[Socket.io] ⚡ リマッチ成立！ [${room.id}]`)

      io.to(room.id).emit('game_start', {
        roomId: room.id,
        currentTurnPlayerId: room.currentTurnPlayerId,
        turnOrder: room.turnOrder,
        players: Array.from(room.playerStates.values()),
        scores: getScoresObject(room.scores),
      })
    } else {
      socket.to(room.id).emit('rematch_waiting', { requesterPlayerId: targetPlayerId })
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
