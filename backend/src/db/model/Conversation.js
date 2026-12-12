import mongoose from 'mongoose'

const participantSchema = new mongoose.Schema(
  {
    // 参与者的用户ID
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    // 角色：仅在群聊中有效
    role: {
      type: String,
      enum: ['member', 'admin', 'owner'],
      default: 'member',
    },

    // 加入时间
    joinAt: {
      type: Date,
      default: Date.now,
    },

    // ---- 以下是每个用户对此会话的个性化设置 ----

    // 在1v1私聊中，当前用户给对方设置的备注昵称
    peerNickname: {
      type: String,
      trim: true,
    },

    // 是否将此会话消息设置为免打扰
    isMuted: {
      type: Boolean,
      default: false,
    },

    // 是否置顶此会话
    isSticky: {
      type: Boolean,
      default: false,
    },

    // 仅记录本人已看到的消息位置，同一毫秒由消息 ID 区分。
    lastReadAt: {
      type: Date,
      default: () => new Date(0),
    },
    lastReadMessageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
  },
  { _id: false }
)

const conversationSchema = new mongoose.Schema(
  {
    // 是否是群聊
    isGroup: {
      type: Boolean,
      required: true,
      default: false,
      index: true,
    },

    // 会话的所有参与者
    participants: [participantSchema],

    // 旧会话在下次打开时补齐。空私聊仅在发起方收件箱中可见。
    privateKey: String,
    hiddenFor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    /* --------- 群聊信息 (isGroup: true 时有效) --------- */
    displayName: {
      type: String,
      trim: true,
    },
    displayAvatar: {
      type: String,
    },
    groupAnnouncement: {
      type: String,
    },

    // 最后一条消息的发送时间，用于对话列表排序
    lastMessageAt: {
      type: Date,
      default: Date.now,
    },
    lastMessageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
    // 最后一条消息的摘要，用于在列表页预览
    lastMessageSnippet: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { timestamps: true }
)

// 1. 核心查询索引：高效查找某个用户的所有会话，并能直接利用此索引按最新消息排序。
conversationSchema.index({ 'participants.userId': 1, lastMessageAt: -1 })
// 数组上的唯一索引会约束单个成员。这里约束排序后的两人组合，兼容无键的存量会话。
conversationSchema.index(
  { privateKey: 1 },
  { unique: true, partialFilterExpression: { privateKey: { $type: 'string' } } }
)

const Conversation = mongoose.model('Conversation', conversationSchema)

export default Conversation
