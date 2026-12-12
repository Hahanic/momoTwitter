import mongoose from 'mongoose'

import Conversation from '../db/model/Conversation.js'
import User from '../db/model/User.js'

const { ObjectId } = mongoose.Types
export const publicUserFields = 'displayName username avatarUrl'

export function chatError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

export function objectId(value) {
  if (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value)) throw chatError('无效的 ID')
  return new ObjectId(value)
}

export function pageSize(value, fallback = 30) {
  if (value == null) return fallback
  if (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) < 1) throw chatError('无效的分页大小')
  return Math.min(Number(value), 100)
}

export function encodeCursor(row, field) {
  const parts = [row[field].getTime(), String(row._id)]
  if (field === 'lastMessageAt') parts.push(Boolean(row.isSticky))
  return Buffer.from(JSON.stringify(parts)).toString('base64url')
}

export function decodeCursor(token, inbox = false) {
  if (typeof token !== 'string' || token.length > 128) throw chatError('无效的分页位置')
  try {
    const parts = JSON.parse(Buffer.from(token, 'base64url').toString())
    const [time, id, sticky] = parts
    if (
      !Number.isSafeInteger(time) ||
      !Number.isFinite(new Date(time).getTime()) ||
      parts.length !== (inbox ? 3 : 2) ||
      (inbox && typeof sticky !== 'boolean')
    )
      throw Error()
    return { at: new Date(time), id: objectId(id), sticky }
  } catch {
    throw chatError('无效的分页位置')
  }
}

export function messageBoundary(at, id, newer = false) {
  const op = newer ? '$gt' : '$lt'
  return { $or: [{ createdAt: { [op]: at } }, { createdAt: at, _id: { [op]: id } }] }
}

// 会话摘要写入后，历史、未读与已读回执才一起进入新位置。
// 旧版会话没有 lastMessageId，旧版消息也没有 clientMessageId。
function publishedThrough(at, id) {
  return {
    $cond: [
      { $eq: [id, null] },
      { $eq: [{ $type: '$clientMessageId' }, 'missing'] },
      { $or: [{ $lt: ['$createdAt', at] }, { $and: [{ $eq: ['$createdAt', at] }, { $lte: ['$_id', id] }] }] },
    ],
  }
}

export async function visibleHistory(user, conversationId) {
  const conv = await Conversation.findOne({
    _id: conversationId,
    'participants.userId': user,
    hiddenFor: { $ne: user },
  })
    .select('lastMessageAt lastMessageId')
    .lean()
  if (!conv) throw chatError('无法访问此会话', 403)
  return { conversationId, $expr: publishedThrough(conv.lastMessageAt, conv.lastMessageId ?? null) }
}

// 先按成员过滤并分页，之后只关联该页的未读消息。100 用作 99+ 的上限。
function inboxStages(userId, conversationId) {
  return [
    {
      $match: {
        'participants.userId': userId,
        hiddenFor: { $ne: userId },
        ...(conversationId && { _id: conversationId }),
      },
    },
    {
      $set: {
        viewer: { $first: { $filter: { input: '$participants', as: 'p', cond: { $eq: ['$$p.userId', userId] } } } },
      },
    },
    { $set: { isSticky: { $ifNull: ['$viewer.isSticky', false] }, isMuted: { $ifNull: ['$viewer.isMuted', false] } } },
  ]
}

function unreadStages(userId) {
  return [
    {
      $lookup: {
        from: 'messages',
        let: {
          cid: '$_id',
          seen: { $ifNull: ['$viewer.lastReadAt', new Date(0)] },
          seenId: { $ifNull: ['$viewer.lastReadMessageId', null] },
          lastAt: '$lastMessageAt',
          lastId: { $ifNull: ['$lastMessageId', null] },
        },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$conversationId', '$$cid'] },
                  { $gte: ['$createdAt', '$$seen'] },
                  { $ne: ['$senderId', userId] },
                  publishedThrough('$$lastAt', '$$lastId'),
                  {
                    $or: [
                      { $gt: ['$createdAt', '$$seen'] },
                      { $and: [{ $ne: ['$$seenId', null] }, { $gt: ['$_id', '$$seenId'] }] },
                    ],
                  },
                ],
              },
            },
          },
          { $sort: { createdAt: 1, _id: 1 } },
          { $limit: 100 },
          { $project: { _id: 1 } },
        ],
        as: 'unread',
      },
    },
    { $set: { unreadCount: { $size: '$unread' }, firstUnreadId: { $first: '$unread._id' } } },
  ]
}

// 所有对外会话响应共用一个白名单。成员的个人设置只能返回给本人。
export async function inbox(user, { id, cursor, limit = 30, online } = {}) {
  const userId = objectId(user)
  const pipeline = inboxStages(userId, id)
  if (cursor) {
    const { at, id: previous, sticky } = decodeCursor(cursor, true)
    pipeline.push({
      $match: {
        $or: [
          ...(sticky ? [{ isSticky: false }] : []),
          { isSticky: sticky, lastMessageAt: { $lt: at } },
          { isSticky: sticky, lastMessageAt: at, _id: { $lt: previous } },
        ],
      },
    })
  }
  if (!id) pipeline.push({ $sort: { isSticky: -1, lastMessageAt: -1, _id: -1 } }, { $limit: limit + 1 })
  pipeline.push(
    ...unreadStages(userId),
    {
      $set: {
        peerId: { $cond: ['$isGroup', null, { $first: { $setDifference: ['$participants.userId', [userId]] } }] },
      },
    },
    { $lookup: { from: 'users', localField: 'peerId', foreignField: '_id', as: 'peer' } },
    { $set: { peer: { $first: '$peer' } } },
    {
      $project: {
        isGroup: 1,
        lastMessageAt: 1,
        lastMessageId: 1,
        lastMessageSnippet: 1,
        isSticky: 1,
        isMuted: 1,
        unreadCount: 1,
        firstUnreadId: 1,
        lastReadAt: '$viewer.lastReadAt',
        lastReadMessageId: '$viewer.lastReadMessageId',
        peerNickname: '$viewer.peerNickname',
        memberCount: { $size: '$participants' },
        peerId: 1,
        username: { $ifNull: ['$peer.username', ''] },
        displayName: {
          $cond: [
            '$isGroup',
            '$displayName',
            { $ifNull: ['$viewer.peerNickname', '$peer.displayName', '$peer.username', '已注销用户'] },
          ],
        },
        displayAvatar: { $cond: ['$isGroup', '$displayAvatar', '$peer.avatarUrl'] },
      },
    }
  )
  const conversations = await Conversation.aggregate(pipeline)
  const hasMore = conversations.length > limit
  if (hasMore) conversations.pop()
  for (const conv of conversations) {
    if (!conv.displayName?.trim()) conv.displayName = conv.isGroup ? '未命名群聊' : conv.username || '已注销用户'
    if (online && conv.peerId) conv.peerOnline = online.has(String(conv.peerId))
  }
  return { conversations, nextCursor: hasMore ? encodeCursor(conversations.at(-1), 'lastMessageAt') : null }
}

export async function conversationFor(user, id, online) {
  const { conversations } = await inbox(String(user), { id: objectId(String(id)), online })
  if (!conversations[0]) throw chatError('无法访问此会话', 403)
  return conversations[0]
}

// 仅在收件箱超过一页时补齐未加载的角标。排除静音会话和已读会话。
export async function unreadByConversation(user) {
  const uid = objectId(user)
  return Conversation.aggregate([
    ...inboxStages(uid),
    { $match: { isMuted: false, $expr: { $gte: ['$lastMessageAt', '$viewer.lastReadAt'] } } },
    ...unreadStages(uid),
    { $match: { unreadCount: { $gt: 0 } } },
    { $project: { unreadCount: 1 } },
  ])
}

export async function openPrivate(user, recipientId) {
  const me = objectId(user)
  const peer = objectId(recipientId)
  if (me.equals(peer)) throw chatError('不能和自己创建私聊')
  if (!(await User.exists({ _id: peer }))) throw chatError('用户不存在', 404)
  const pair = [me, peer].sort((a, b) => String(a).localeCompare(String(b)))
  const privateKey = pair.join(':')
  await Conversation.init()
  let conv = await Conversation.findOne({ privateKey }).lean()
  let created = false
  try {
    if (!conv) {
      // 只给确定的一条旧会话补键，不改动已有消息或合并有分歧的历史。
      conv = await Conversation.findOneAndUpdate(
        {
          isGroup: false,
          privateKey: { $exists: false },
          'participants.userId': { $all: pair },
          'participants.2': { $exists: false },
        },
        { $set: { privateKey } },
        { sort: { lastMessageAt: -1, _id: -1 }, new: true }
      ).lean()
    }
    if (!conv) {
      const result = await Conversation.findOneAndUpdate(
        { privateKey },
        { $setOnInsert: { isGroup: false, hiddenFor: peer, participants: pair.map((userId) => ({ userId })) } },
        { upsert: true, new: true, includeResultMetadata: true }
      )
      created = Boolean(result.lastErrorObject.upserted)
      conv = result.value
    }
  } catch (error) {
    if (error.code !== 11000) throw error
    conv = await Conversation.findOne({ privateKey }).lean()
    if (!conv) throw error
  }
  // 双方都主动打开后，双方可见，但仍不产生任何未读通知。
  if (conv.hiddenFor?.equals(me)) {
    await Conversation.updateOne({ _id: conv._id, hiddenFor: me }, { $unset: { hiddenFor: 1 } })
    delete conv.hiddenFor
  }
  return { conv, created }
}

export async function createGroup(user, body) {
  const name = typeof body.groupName === 'string' ? body.groupName.trim() : ''
  if (!name || name.length > 50) throw chatError('群聊名称应为 1 到 50 个字符')
  const input = body.participantIds ?? body.participants
  if (!Array.isArray(input) || input.length > 50) throw chatError('请选择 2 到 49 位其他成员')
  const others = new Set(input.map((p) => String(objectId(typeof p === 'string' ? p : p?.userId))))
  others.delete(user)
  if (others.size < 2 || others.size > 49) throw chatError('请选择 2 到 49 位其他成员')
  if ((await User.countDocuments({ _id: { $in: [...others] } })) !== others.size) throw chatError('部分成员不存在')
  return Conversation.create({
    isGroup: true,
    displayName: name,
    displayAvatar: typeof body.groupAvatar === 'string' ? body.groupAvatar : '',
    participants: [{ userId: user, role: 'owner' }, ...Array.from(others, (userId) => ({ userId, role: 'member' }))],
  })
}
