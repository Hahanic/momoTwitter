import Conversation from '../db/model/Conversation.js'
import { inConversation, readThrough, saveMessage } from '../services/chatMessages.js'
import { objectId } from '../services/chatService.js'
import { verifyAccessToken } from '../utils/index.js'

export const userSockets = new Map()
const personalRoom = (user) => 'user:' + user
const participantIds = (conv) => conv.participants.map((p) => String(p.userId))

// 新连接和多个标签页都加入用户自己的房间，接收消息无需等待历史会话查询。
export function notifyMembers(io, conv, event, payload) {
  io.to(participantIds(conv).map(personalRoom)).emit(event, payload)
}

export function joinConversation(io, conv) {
  const room = String(conv._id)
  for (const user of participantIds(conv)) {
    if (String(conv.hiddenFor) === user) continue
    for (const id of userSockets.get(user) || []) {
      const socket = io.sockets.sockets.get(id)
      if (!socket) continue
      socket.join(room)
      if (!conv.isGroup && !conv.hiddenFor) {
        socket.data.privateRooms.add(room)
        const peer = participantIds(conv).find((other) => other !== user)
        if (peer) socket.emit('presence', { userId: peer, status: userSockets.has(peer) ? 'online' : 'offline' })
      }
    }
  }
}

function respond(socket, ack, result) {
  if (typeof ack === 'function') ack(result)
  else if (!result.ok) socket.emit('chatError', result)
}

export function initSocket(io) {
  // 同一账号共享已经通知过的私聊房间。最后离开的标签页可能还在加载会话列表。
  const privateRoomsByUser = new Map()
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token
      if (!token) return next(new Error('NO_TOKEN'))
      socket.data.userId = String(objectId(verifyAccessToken(token)))
      next()
    } catch {
      next(new Error('AUTH_FAIL'))
    }
  })

  io.on('connection', async (socket) => {
    const userId = socket.data.userId
    const ownRoom = personalRoom(userId)
    const sockets = userSockets.get(userId) ?? new Set()
    userSockets.set(userId, sockets)
    sockets.add(socket.id)
    socket.join(ownRoom)
    const rooms = privateRoomsByUser.get(userId) ?? new Set()
    privateRoomsByUser.set(userId, rooms)
    socket.data.privateRooms = rooms

    // 必须在第一次 await 前注册，避免快速关页或立即发信时漏事件。
    socket.on('disconnect', () => {
      sockets.delete(socket.id)
      if (sockets.size) return
      userSockets.delete(userId)
      privateRoomsByUser.delete(userId)
      if (rooms.size)
        io.to([...rooms])
          .except(ownRoom)
          .emit('presence', { userId, status: 'offline' })
    })

    function handle(event, dispatch) {
      socket.on(event, async (data, ack) => {
        try {
          const id = String(objectId(data?.conversationId))
          const payload = await inConversation(id, () => dispatch(data))
          respond(socket, ack, { ok: true, ...payload })
        } catch (error) {
          if (!error.statusCode) console.error('聊天操作失败', event, error.name)
          respond(socket, ack, {
            ok: false,
            code: error.statusCode || 500,
            message: error.statusCode ? error.message : '暂未确认，请稍后重试',
          })
        }
      })
    }

    handle('sendMessage', async (data) => {
      const { conv, payload, changed } = await saveMessage(userId, data)
      if (changed) {
        if (conv.hiddenFor || !conv.lastMessageId) joinConversation(io, { ...conv, hiddenFor: null })
        notifyMembers(io, conv, 'newMessage', payload)
      }
      return payload
    })

    handle('markRead', async (data) => {
      const { conversation, changed } = await readThrough(userId, data)
      if (changed) io.to(ownRoom).emit('conversationRead', { conversation })
      return { conversation }
    })

    try {
      const conversations = await Conversation.find({ 'participants.userId': userId, hiddenFor: { $ne: userId } })
        .select('_id participants.userId isGroup hiddenFor')
        .lean()
      if (!socket.connected) return
      const online = new Set()
      const joined = []
      for (const conv of conversations) {
        const id = String(conv._id)
        socket.join(id)
        if (conv.isGroup || conv.hiddenFor) continue
        if (!rooms.has(id)) {
          joined.push(id)
          rooms.add(id)
        }
        for (const peer of participantIds(conv)) {
          if (peer !== userId && userSockets.has(peer)) online.add(peer)
        }
      }
      socket.emit('presence:init', { onlineUserIds: [...online] })
      if (joined.length) socket.to(joined).except(ownRoom).emit('presence', { userId, status: 'online' })
      socket.emit('connected', { userId })
    } catch (error) {
      console.error('聊天初始化失败', error.name)
      socket.disconnect(true)
    }
  })
}
