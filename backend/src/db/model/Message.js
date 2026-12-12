import mongoose from 'mongoose'

const messageSchema = new mongoose.Schema(
  {
    clientMessageId: { type: String, maxlength: 100 },
    // 该消息所属的对话ID
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true, // 必须索引，这是获取聊天记录的核心查询条件
    },
    // 消息发送者的用户ID
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    // 消息的文本内容
    content: {
      type: String,
      trim: true,
    },
    media: [
      {
        type: { type: String, enum: ['image', 'video', 'gif'], required: true },
        url: { type: String, required: true },
      },
    ],
  },
  { timestamps: true }
)

// 摘要、投递和重试由同一发送流程负责，消息模型不再二次更新会话。
messageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 })
messageSchema.index(
  { conversationId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { clientMessageId: { $type: 'string' } } }
)

export default mongoose.model('Message', messageSchema)
