import { randomUUID } from 'node:crypto'

import Conversation from '../db/model/Conversation.js'
import Message from '../db/model/Message.js'

import {
  chatError,
  conversationFor,
  encodeCursor,
  messageBoundary,
  objectId,
  publicUserFields,
  visibleHistory,
} from './chatService.js'

// 单进程中按会话串行分配消息位置。不同会话相互独立，重试去重仍由数据库保证。
const queue = new Map()
export async function inConversation(id, operation) {
  const previous = queue.get(id) || Promise.resolve()
  const task = previous.then(operation, operation)
  queue.set(id, task)
  try {
    return await task
  } finally {
    if (queue.get(id) === task) queue.delete(id)
  }
}

export async function saveMessage(user, data) {
  const conversationId = objectId(data.conversationId)
  const content = typeof data.content === 'string' ? data.content.trim() : ''
  if (!content || content.length > 5000) throw chatError('消息长度应为 1 到 5000 个字符')
  if (data.media?.length) throw chatError('暂不支持私信附件')
  // 没有提供此字段的旧版客户端仍可发送文本，新版每次重试必须沿用原值。
  const clientMessageId = data.clientMessageId ?? randomUUID()
  if (typeof clientMessageId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(clientMessageId))
    throw chatError('消息标识无效')
  const conv = await Conversation.findOne({
    _id: conversationId,
    'participants.userId': user,
    hiddenFor: { $ne: user },
  }).lean()
  if (!conv) throw chatError('无法访问此会话', 403)
  await Message.init()
  const key = { conversationId, senderId: user, clientMessageId }
  // 用真实落库顺序检测断档。上一条消息可能已经入库，但未能写入会话摘要。
  const [existing, latest] = await Promise.all([
    Message.findOne(key),
    Message.findOne({ conversationId }).sort({ createdAt: -1, _id: -1 }).select('createdAt').lean(),
  ])
  let msg = existing
  let inserted = false
  if (!msg) {
    const createdAt = new Date(Math.max(Date.now(), latest ? latest.createdAt.getTime() + 1 : 0))
    try {
      msg = await Message.create({ ...key, content, createdAt })
      inserted = true
    } catch (error) {
      if (error.code !== 11000) throw error
      msg = await Message.findOne(key)
      if (!msg) throw error
    }
  }
  if (msg.content !== content) throw chatError('消息标识已使用，请检查待发内容', 409)

  // 重试时 latest 可能就是本条消息，或是更晚的另一条。回执仍须返回原来的前一条。
  const previous = inserted
    ? latest
    : await Message.findOne({ conversationId, ...messageBoundary(msg.createdAt, msg._id) })
        .sort({ createdAt: -1, _id: -1 })
        .select('_id')
        .lean()
  await msg.populate('senderId', publicUserFields)
  const snippet = Array.from(msg.content).slice(0, 100).join('')
  // 消息已保存但摘要写入中断时，同一标识重试可以修复摘要，不回退最新位置。
  const updated = await Conversation.updateOne(
    {
      _id: conversationId,
      $or: [
        { lastMessageAt: { $lt: msg.createdAt } },
        { lastMessageAt: msg.createdAt, lastMessageId: { $lt: msg._id } },
        { lastMessageId: { $exists: false } },
      ],
    },
    {
      $set: { lastMessageAt: msg.createdAt, lastMessageId: msg._id, lastMessageSnippet: snippet },
      $unset: { hiddenFor: 1 },
    }
  )
  const payload = {
    conversationId: String(conversationId),
    message: msg.toObject(),
    cursor: encodeCursor(msg, 'createdAt'),
    previousMessageId: previous?._id ?? null,
    lastMessageSnippet: snippet,
  }
  return { conv, payload, changed: updated.modifiedCount === 1 }
}

export async function readThrough(user, data) {
  const conversationId = objectId(data.conversationId)
  const messageId = objectId(data.messageId)
  const scope = await visibleHistory(user, conversationId)
  const target = await Message.findOne({ ...scope, _id: messageId, senderId: { $ne: user } })
    .select('createdAt')
    .lean()
  if (!target) throw chatError('已读位置无效')
  // 按消息而非客户端或服务器当前时间更新，旧设备的延迟事件不能使位置倒退。
  const { modifiedCount } = await Conversation.updateOne(
    {
      _id: conversationId,
      participants: {
        $elemMatch: {
          userId: user,
          $or: [
            { lastReadAt: { $lt: target.createdAt } },
            { lastReadAt: { $exists: false } },
            { lastReadAt: target.createdAt, lastReadMessageId: { $lt: messageId } },
          ],
        },
      },
    },
    {
      $set: { 'participants.$.lastReadAt': target.createdAt, 'participants.$.lastReadMessageId': messageId },
    }
  )
  return { changed: modifiedCount === 1, conversation: await conversationFor(user, conversationId) }
}
