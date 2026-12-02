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
  if (!origin) return true // 同一オリジンやcurl/モバイルアプリ等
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

// Renderおよび各種クラウド用のヘルスチェック用APIエンドポイント
app.get(['/', '/health', '/api/health'], (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'Yubisuma Online Backend',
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

// プレイヤーデータモデル (playerIdベース)
interface PlayerState {
  playerId: string
  socketId: string
  hands: { left: boolean; right: boolean }
  selectedAction: 'none' | 'left' | 'right' | 'both' | null
  selectedCall: number | null
  preference: 'first' | 'second' | null
  isOnline: boolean
}

// ルームデータモデル
interface Room {
  id: string
  players: string[] // playerIdの配列
  createdAt: Date
  lastActivityAt: number // タイムスタンプ
  gameState: 'waiting' | 'deciding_turn' | 'playing' | 'game_over'
  currentTurnPlayerId: string
  playerStates: Map<string, PlayerState> // Key: playerId
  rematchRequests: Set<string> // Set of playerId
  scores: Map<string, number> // Key: playerId
  disconnectTimer?: NodeJS.Timeout
}

const rooms = new Map<string, Room>()

// 定期クリーナーの設定 (5分ごと)
const CLEANUP_INTERVAL = 5 * 60 * 1000 // 5分
const WAITING_MAX_AGE = 30 * 60 * 1000 // 30分
const INACTIVE_MAX_AGE = 60 * 60 * 1000 // 60分

setInterval(() => {
  const now = Date.now()
  rooms.forEach((room, roomId) => {
    const isWaitingExpired = room.gameState === 'waiting' && now - room.createdAt.getTime() > WAITING_MAX_AGE
    const isInactiveExpired = now - room.lastActivityAt > INACTIVE_MAX_AGE

    if (isWaitingExpired || isInactiveExpired) {
      if (room.disconnectTimer) clearTimeout(room.disconnectTimer)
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

// プレイヤー退出・切断処理
function leaveAllRooms(socketId: string, explicitLeave = false) {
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

      if (explicitLeave) {
        room.players = room.players.filter((id) => id !== targetPlayerId)
        room.playerStates.delete(targetPlayerId)
        room.rematchRequests.delete(targetPlayerId)

        io.to(roomId).emit('opponent_left', {
          playerId: targetPlayerId,
          message: '相手が部屋を退出しました。',
        })

        if (room.players.length === 0) {
          if (room.disconnectTimer) clearTimeout(room.disconnectTimer)
          rooms.delete(roomId)
          console.log(`[Socket.io] 🧹 空のルームを削除しました: ${roomId}`)
        }
      } else {
        if (room.gameState === 'playing' || room.gameState === 'deciding_turn') {
          console.log(`[Socket.io] ⏳ プレイヤー ${targetPlayerId} が一時切断。20秒間の猶予タイマーを開始します [${roomId}]`)

          io.to(roomId).emit('opponent_reconnecting', {
            playerId: targetPlayerId,
            message: '相手が切断しました。復帰を待っています（最大20秒）...',
          })

          if (!room.disconnectTimer) {
            room.disconnectTimer = setTimeout(() => {
              console.log(`[Socket.io] ⏰ 20秒経過: プレイヤー ${targetPlayerId} は復帰しませんでした。対戦を終了します [${roomId}]`)
              io.to(roomId).emit('opponent_disconnected', {
                message: '対戦相手が復帰しなかったため対戦を終了します。',
              })
              rooms.delete(roomId)
            }, 20000)
          }
        } else {
          room.players = room.players.filter((id) => id !== targetPlayerId)
          room.playerStates.delete(targetPlayerId)
          room.rematchRequests.delete(targetPlayerId)

          io.to(roomId).emit('opponent_left', {
            playerId: targetPlayerId,
            message: '相手が部屋を退出しました。',
          })

          if (room.players.length === 0) {
            rooms.delete(roomId)
            console.log(`[Socket.io] 🧹 空のルームを削除しました: ${roomId}`)
          }
        }
      }
    }
  })
}

// 4. Socket.io リアルタイム通信接続イベント
io.on('connection', (socket) => {
  console.log(`[Socket.io] 🟢 クライアントが接続しました: ${socket.id}`)

  // 明示的な部屋退出イベント
  socket.on('leave_room', () => {
    console.log(`[Socket.io] 🚪 部屋退出リクエスト: ${socket.id}`)
    leaveAllRooms(socket.id, true)
  })

  // ルーム作成リクエスト
  socket.on('create_room', (data: { playerId?: string }) => {
    leaveAllRooms(socket.id, true)

    const playerId = data?.playerId || 'p_' + socket.id
    const roomId = generateRoomId()
    const now = Date.now()

    const room: Room = {
      id: roomId,
      players: [playerId],
      createdAt: new Date(),
      lastActivityAt: now,
      gameState: 'waiting',
      currentTurnPlayerId: '',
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
            isOnline: true,
          },
        ],
      ]),
      rematchRequests: new Set(),
      scores: new Map([[playerId, 0]]),
    }

    rooms.set(roomId, room)
    socket.join(roomId)
    console.log(`[Socket.io] 🏠 ルーム作成成功: ${roomId} (作成者: ${playerId})`)

    socket.emit('room_created', { roomId, players: [playerId] })
  })

  // ルーム参加リクエスト
  socket.on('join_room', (data: { roomId?: string; playerId?: string } | string) => {
    const roomId = typeof data === 'string' ? data : data?.roomId
    const playerId = typeof data === 'string' ? 'p_' + socket.id : data?.playerId || 'p_' + socket.id

    if (!roomId) {
      socket.emit('room_error', { message: '合言葉を入力してください。' })
      return
    }

    const room = rooms.get(roomId)
    if (!room) {
      socket.emit('room_error', { message: '指定された合言葉の部屋が存在しません。' })
      return
    }

    if (room.players.length >= 2) {
      socket.emit('room_error', { message: 'この部屋はすでに満室です。' })
      return
    }

    leaveAllRooms(socket.id, true)
    room.players.push(playerId)
    room.lastActivityAt = Date.now()
    socket.join(roomId)

    console.log(`[Socket.io] 🤝 ルーム参加成功: ${roomId} (参加者: ${playerId})`)

    room.gameState = 'deciding_turn'
    if (room.disconnectTimer) {
      clearTimeout(room.disconnectTimer)
      room.disconnectTimer = undefined
    }

    room.scores.set(room.players[0]!, 0)
    room.scores.set(room.players[1]!, 0)

    room.playerStates.clear()
    room.players.forEach((pId) => {
      room.playerStates.set(pId, {
        playerId: pId,
        socketId: pId === playerId ? socket.id : room.playerStates.get(pId)?.socketId || '',
        hands: { left: true, right: true },
        selectedAction: null,
        selectedCall: null,
        preference: null,
        isOnline: true,
      })
    })

    io.to(roomId).emit('room_joined', {
      roomId,
      players: room.players,
    })

    io.to(roomId).emit('match_found', {
      roomId,
      players: room.players,
    })
  })

  // リロード後の復帰リクエスト (rejoin_room)
  socket.on('rejoin_room', (data: { roomId: string; playerId: string }) => {
    const { roomId, playerId } = data
    const room = rooms.get(roomId)

    if (room && room.players.includes(playerId)) {
      console.log(`[Socket.io] 🔄 リロード復帰成功: ルーム ${roomId}, プレイヤー ${playerId}`)
      room.lastActivityAt = Date.now()

      if (room.disconnectTimer) {
        clearTimeout(room.disconnectTimer)
        room.disconnectTimer = undefined
      }

      socket.join(roomId)
      let pState = room.playerStates.get(playerId)
      if (pState) {
        pState.socketId = socket.id
        pState.isOnline = true
      } else {
        pState = {
          playerId,
          socketId: socket.id,
          hands: { left: true, right: true },
          selectedAction: null,
          selectedCall: null,
          preference: null,
          isOnline: true,
        }
        room.playerStates.set(playerId, pState)
      }

      socket.emit('rejoin_success', {
        roomId,
        gameState: room.gameState,
        currentTurnPlayerId: room.currentTurnPlayerId,
        playerStates: Array.from(room.playerStates.values()),
        scores: getScoresObject(room.scores),
      })

      socket.to(roomId).emit('opponent_reconnected', {
        playerId,
        message: '相手が再接続しました！',
      })
    } else {
      console.log(`[Socket.io] ❌ リロード復帰失敗: ルーム ${roomId} は存在しません。`)
      socket.emit('rejoin_failed', {
        message: '部屋が存在しないか、有効期限が切れています。',
      })
    }
  })

  // 先攻・後攻希望提出
  socket.on(
    'submit_turn_preference',
    (data: { roomId?: string; playerId?: string; preference: 'first' | 'second' }) => {
      const preference = data?.preference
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

      // 二重送信・フェーズ不整合ガード
      if (!room || room.gameState !== 'deciding_turn') {
        console.warn(`[Socket.io] ⚠️ 希望選択拒否 (${socket.id}): ゲーム状態不一致 (gameState=${room?.gameState})`)
        return
      }

      room.lastActivityAt = Date.now()

      let pState = playerId ? room.playerStates.get(playerId) : undefined
      if (!pState) {
        room.playerStates.forEach((ps) => {
          if (ps.socketId === socket.id) pState = ps
        })
      }

      if (!pState) return

      // 二重送信ガード: 既に提出済み
      if (pState.preference !== null) {
        console.warn(`[Socket.io] ⚠️ 希望選択拒否 (${pState.playerId}): 既に希望送信済み`)
        return
      }

      pState.preference = preference
      console.log(`[Socket.io] 🗳️ 希望受信 [${room.id}] (${pState.playerId}): ${preference}`)

      const allSubmitted = room.players.every((id) => {
        const state = room.playerStates.get(id)
        return state && state.preference !== null
      })

      if (allSubmitted && room.players.length === 2) {
        console.log(`[Socket.io] 📊 両者の希望が揃ったため判定を開始します [${room.id}]`)

        const [p1Id, p2Id] = room.players
        const p1State = room.playerStates.get(p1Id!)!
        const p2State = room.playerStates.get(p2Id!)!

        let firstPlayerId: string
        let reason: 'preferred' | 'random'

        if (p1State.preference !== p2State.preference) {
          reason = 'preferred'
          firstPlayerId = p1State.preference === 'first' ? p1Id! : p2Id!
        } else {
          reason = 'random'
          firstPlayerId = Math.random() < 0.5 ? p1Id! : p2Id!
        }

        room.currentTurnPlayerId = firstPlayerId
        room.gameState = 'playing'

        const preferenceResultPayload = {
          roomId: room.id,
          firstPlayerSocketId: firstPlayerId,
          firstPlayerId,
          reason,
          playerStates: Array.from(room.playerStates.values()),
          scores: getScoresObject(room.scores),
        }

        console.log(`[Socket.io] 🎯 先攻確定 [${room.id}]: ${firstPlayerId} (理由: ${reason})`)

        io.to(room.id).emit('turn_preference_result', preferenceResultPayload)

        setTimeout(() => {
          const currentRoom = rooms.get(room.id)
          if (currentRoom && currentRoom.gameState === 'playing') {
            console.log(`[Socket.io] 🚀 2秒経過: game_start をルーム [${room.id}] に一斉送信`)
            io.to(room.id).emit('game_start', {
              roomId: room.id,
              currentTurnSocketId: room.currentTurnPlayerId,
              currentTurnPlayerId: room.currentTurnPlayerId,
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

      // 二重送信・フェーズ不整合ガード
      if (!room || room.gameState !== 'playing') {
        console.warn(`[Socket.io] ⚠️ submit_action 拒否 (${socket.id}): ゲーム状態不一致 (gameState=${room?.gameState})`)
        return
      }

      room.lastActivityAt = Date.now()

      let pState = playerId ? room.playerStates.get(playerId) : undefined
      if (!pState) {
        room.playerStates.forEach((ps) => {
          if (ps.socketId === socket.id) pState = ps
        })
      }

      if (!pState) return

      // 二重送信ガード: 今ターン既に選択済み
      if (pState.selectedAction !== null) {
        console.warn(`[Socket.io] ⚠️ submit_action 拒否 (${pState.playerId}): 二重送信`)
        return
      }

      // --- アクションの厳密な検証 ---
      const validActions = ['none', 'left', 'right', 'both']
      if (!validActions.includes(action)) {
        console.warn(`[Socket.io] ⚠️ submit_action 拒否 (${pState.playerId}): 不正なアクション名 ${action}`)
        socket.emit('action_error', { message: '不正なアクションです。' })
        return
      }

      if (action === 'left' && !pState.hands.left) {
        console.warn(`[Socket.io] ⚠️ submit_action 拒否 (${pState.playerId}): 消滅済みの左手を指定`)
        socket.emit('action_error', { message: 'すでに消滅している手を選択できません。' })
        return
      }

      if (action === 'right' && !pState.hands.right) {
        console.warn(`[Socket.io] ⚠️ submit_action 拒否 (${pState.playerId}): 消滅済みの右手を指定`)
        socket.emit('action_error', { message: 'すでに消滅している手を選択できません。' })
        return
      }

      if (action === 'both' && (!pState.hands.left || !pState.hands.right)) {
        console.warn(`[Socket.io] ⚠️ submit_action 拒否 (${pState.playerId}): 両手が揃っていないのにbothを指定`)
        socket.emit('action_error', { message: '両手が揃っていないため選択できません。' })
        return
      }

      // --- コールの厳密な検証 ---
      const isAttacker = pState.playerId === room.currentTurnPlayerId
      let validatedCall: number | null = null

      if (isAttacker) {
        let totalActiveFingers = 0
        room.playerStates.forEach((ps) => {
          totalActiveFingers += getHandCount(ps.hands)
        })

        if (
          typeof call !== 'number' ||
          !Number.isInteger(call) ||
          call < 0 ||
          call > totalActiveFingers
        ) {
          console.warn(`[Socket.io] ⚠️ submit_action 拒否 (${pState.playerId}): 不正なコール値 ${call} (許容範囲: 0〜${totalActiveFingers})`)
          socket.emit('action_error', { message: `予想コール数は 0〜${totalActiveFingers} の整数で入力してください。` })
          return
        }

        validatedCall = call
      } else {
        validatedCall = null
      }

      pState.selectedAction = action
      pState.selectedCall = validatedCall

      console.log(`[Socket.io] 📩 アクション受理 [${room.id}] (${pState.playerId}): action=${action}, call=${validatedCall}`)

      // 相手に「準備完了（吹き出し表示用）」を通知
      socket.to(room.id).emit('opponent_ready', { playerId: pState.playerId })

      // 両プレイヤーのアクションが揃ったか確認
      const allSubmitted = room.players.every((id) => {
        const state = room.playerStates.get(id)
        return state && state.selectedAction !== null
      })

      if (allSubmitted) {
        const attackerId = room.currentTurnPlayerId
        const defenderId = room.players.find((id) => id !== attackerId)!

        const attackerState = room.playerStates.get(attackerId)!
        const defenderState = room.playerStates.get(defenderId)!

        // 立ち本数計算
        let pCount = 0
        if (attackerState.selectedAction === 'both') pCount = 2
        else if (attackerState.selectedAction === 'left' || attackerState.selectedAction === 'right') pCount = 1

        let eCount = 0
        if (defenderState.selectedAction === 'both') eCount = 2
        else if (defenderState.selectedAction === 'left' || defenderState.selectedAction === 'right') eCount = 1

        const actualTotalUp = pCount + eCount
        const isMatch = attackerState.selectedCall === actualTotalUp

        let winnerPlayerId: string | null = null

        if (isMatch) {
          // 的中した攻撃側の手を1つ減らす
          if (attackerState.hands.left) {
            attackerState.hands.left = false
          } else if (attackerState.hands.right) {
            attackerState.hands.right = false
          }

          if (getHandCount(attackerState.hands) === 0) {
            winnerPlayerId = attackerId
            room.gameState = 'game_over'
            const currentScore = (room.scores.get(winnerPlayerId) || 0) + 1
            room.scores.set(winnerPlayerId, currentScore)
            console.log(`[Socket.io] 🏆 勝者決定: ${winnerPlayerId} (通算: ${currentScore}勝)`)
          }
        }

        const nextTurnPlayerId = defenderId

        const turnResultPayload = {
          currentCall: attackerState.selectedCall,
          attackerSocketId: attackerState.socketId,
          attackerPlayerId: attackerId,
          attackerAction: attackerState.selectedAction,
          defenderSocketId: defenderState.socketId,
          defenderPlayerId: defenderId,
          defenderAction: defenderState.selectedAction,
          actualTotalUp,
          isMatch,
          winnerSocketId: winnerPlayerId ? room.playerStates.get(winnerPlayerId)?.socketId : null,
          winnerPlayerId,
          nextTurnSocketId: room.playerStates.get(nextTurnPlayerId)?.socketId,
          nextTurnPlayerId,
          playerStates: Array.from(room.playerStates.values()),
          scores: getScoresObject(room.scores),
        }

        if (!winnerPlayerId) {
          room.currentTurnPlayerId = nextTurnPlayerId
        }

        // 入力データ持ち越しを防ぐためリセット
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

    // 二重送信・フェーズ不整合ガード
    if (!room || room.gameState !== 'game_over' || room.players.length < 2) {
      console.warn(`[Socket.io] ⚠️ リマッチ拒否 (${socket.id}): ゲーム状態不一致 (gameState=${room?.gameState})`)
      return
    }

    room.lastActivityAt = Date.now()

    let targetPlayerId = playerId
    if (!targetPlayerId) {
      room.playerStates.forEach((ps, pId) => {
        if (ps.socketId === socket.id) targetPlayerId = pId
      })
    }

    if (!targetPlayerId) return

    // 二重送信ガード
    if (room.rematchRequests.has(targetPlayerId)) {
      console.warn(`[Socket.io] ⚠️ リマッチ拒否 (${targetPlayerId}): 既にリマッチ要求済み`)
      return
    }

    room.rematchRequests.add(targetPlayerId)
    console.log(`[Socket.io] 🔄 リマッチ希望 [${room.id}] (${targetPlayerId}). 合計: ${room.rematchRequests.size}/2`)

    if (room.rematchRequests.size === 1) {
      socket.to(room.id).emit('rematch_waiting', { requesterPlayerId: targetPlayerId })
    } else if (room.rematchRequests.size >= 2) {
      room.rematchRequests.clear()
      room.gameState = 'playing'

      const isFirstTurn = Math.random() < 0.5
      room.currentTurnPlayerId = isFirstTurn ? room.players[0]! : room.players[1]!

      room.playerStates.forEach((pState) => {
        pState.hands = { left: true, right: true }
        pState.selectedAction = null
        pState.selectedCall = null
      })

      console.log(`[Socket.io] ⚡ リマッチ成立！ [${room.id}]: 先攻=${room.currentTurnPlayerId}`)

      io.to(room.id).emit('game_start', {
        roomId: room.id,
        currentTurnSocketId: room.currentTurnPlayerId,
        currentTurnPlayerId: room.currentTurnPlayerId,
        players: Array.from(room.playerStates.values()),
        scores: getScoresObject(room.scores),
      })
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
  console.log(`🚀 サーバー起動完了!`)
  console.log(`📡 URL: http://localhost:${PORT}`)
  console.log(`🔒 CORS許可オリジン: ${allowedOrigins.join(', ')}`)
  console.log(`=================================`)
})
