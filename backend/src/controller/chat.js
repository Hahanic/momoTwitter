import Conversation from '../db/model/Conversation.js'
import Message from '../db/model/Message.js'
import User from '../db/model/User.js'
import {
  chatError,
  conversationFor,
  createGroup,
  decodeCursor,
  encodeCursor,
  inbox,
  messageBoundary,
  objectId,
  openPrivate,
  pageSize,
  publicUserFields,
  unreadByConversation,
  visibleHistory,
} from '../services/chatService.js'
import { joinConversation, notifyMembers } from '../socket/index.js'
import { sendResponse } from '../utils/index.js'

export async function getMyConversations(req, res) {
  const { cursor, limit } = req.query
  const list = await inbox(req.user.id, { cursor, limit: pageSize(limit), online: req.userSockets })
  sendResponse(res, 200, '成功', list)
}

export async function getUnread(req, res) {
  const unread = await unreadByConversation(req.user.id)
  sendResponse(res, 200, '成功', { unread })
}

export async function getConversation(req, res) {
  const conversation = await conversationFor(req.user.id, req.params.conversationId, req.userSockets)
  sendResponse(res, 200, '成功', { conversation })
}

export async function updateChatSettings(req, res) {
  const id = objectId(req.params.conversationId)
  const user = req.user.id
  const { isSticky, isMuted, peerNickname } = req.body ?? {}
  if (
    typeof isSticky !== 'boolean' ||
    typeof isMuted !== 'boolean' ||
    (peerNickname !== undefined && (typeof peerNickname !== 'string' || peerNickname.trim().length > 30))
  ) {
    throw chatError('会话设置格式不正确')
  }
  const update = { $set: { 'participants.$.isSticky': isSticky, 'participants.$.isMuted': isMuted } }
  const query = { _id: id, 'participants.userId': user, hiddenFor: { $ne: user } }
  if (peerNickname !== undefined) {
    query.isGroup = false
    if (peerNickname.trim()) update.$set['participants.$.peerNickname'] = peerNickname.trim()
    else update.$unset = { 'participants.$.peerNickname': 1 }
  }
  const result = await Conversation.updateOne(query, update)
  if (!result.matchedCount) throw chatError('无法更新会话设置', 403)
  const conversation = await conversationFor(user, id, req.userSockets)
  req.io.to('user:' + user).emit('conversationSettings', { conversation })
  sendResponse(res, 200, '已保存', { conversation })
}

export async function searchRecipients(req, res) {
  const term = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@/, '') : ''
  if (!term || term.length > 50) throw chatError('请输入昵称或用户名')
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(escaped, 'i')
  const users = await User.find({
    _id: { $ne: req.user.id },
    $or: [{ username: match }, { displayName: match }],
  })
    .select(publicUserFields)
    .sort({ username: 1 })
    .limit(20)
    .lean()
  sendResponse(res, 200, '成功', { users })
}

export async function createConversation(req, res) {
  const user = req.user.id
  const body = req.body ?? {}
  if (body.isGroup != null && typeof body.isGroup !== 'boolean') throw chatError('会话类型无效')
  if (body.isGroup) {
    const group = await createGroup(user, body)
    joinConversation(req.io, group)
    const conversation = await conversationFor(user, group._id)
    // 刚创建的群没有个人设置和未读，所有成员共享同一份安全的初始视图。
    notifyMembers(req.io, group, 'newConversation', { conversation })
    return sendResponse(res, 201, '群聊已创建', { conversation })
  }
  const { conv, created } = await openPrivate(user, body.recipientId)
  joinConversation(req.io, conv)
  const conversation = await conversationFor(user, conv._id, req.userSockets)
  sendResponse(res, created ? 201 : 200, '成功', { conversation })
}

export async function getMessages(req, res) {
  const conversationId = objectId(req.params.conversationId)
  const limit = pageSize(req.query.limit)
  const { cursor, after } = req.query
  if (cursor && after) throw chatError('请选择一个翻页方向')
  const query = await visibleHistory(req.user.id, conversationId)
  if (cursor || after) {
    const { at, id } = decodeCursor(cursor || after)
    Object.assign(query, messageBoundary(at, id, Boolean(after)))
  }
  const order = after ? 1 : -1
  const messages = await Message.find(query)
    .sort({ createdAt: order, _id: order })
    .limit(limit + 1)
    .populate('senderId', publicUserFields)
    .lean()
  const more = messages.length > limit
  if (more) messages.pop()
  const nextCursor = more ? encodeCursor(messages.at(-1), 'createdAt') : null
  if (!after) messages.reverse()
  // 首次打开空会话也返回起点，否则断线期间收到超过一页时只会取回最后一页。
  const latestCursor = messages.length
    ? encodeCursor(messages.at(-1), 'createdAt')
    : !cursor && !after
      ? encodeCursor({ createdAt: new Date(0), _id: '000000000000000000000000' }, 'createdAt')
      : null
  sendResponse(res, 200, '成功', { messages, nextCursor, latestCursor })
}
