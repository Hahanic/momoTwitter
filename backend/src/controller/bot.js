import AiConversation from '../db/model/AiConversation.js'
import { chatWithAI, readChatContent } from '../services/aiService.js'
import { sendResponse } from '../utils/index.js'

// 最大上下文消息数
const MAX_CONTEXT_MESSAGES = 50

export const chatWithBot = async (req, res) => {
  const { message } = req.body
  const conversationId = req.params.id
  const userId = req.user.id

  if (!message || typeof message !== 'string' || message.trim() === '') {
    return sendResponse(res, 400, '消息内容不能为空')
  }

  let conversation
  if (conversationId) {
    conversation = await AiConversation.findOne({ _id: conversationId, userId: userId })
    if (!conversation) {
      return sendResponse(res, 404, '对话未找到')
    }
  } else {
    conversation = new AiConversation({
      userId: userId,
      title: message.substring(0, 20),
      messages: [
        {
          role: 'system',
          content: '你是一个乐于助人的AI助手。只能使用markdown格式回复。',
        },
      ],
    })
  }

  const userMessage = { role: 'user', content: message }
  conversation.messages.push(userMessage)

  const systemMessage = conversation.messages.find((m) => m.role === 'system')
  const recentMessages = conversation.messages.filter((m) => m.role !== 'system').slice(-MAX_CONTEXT_MESSAGES)
  const messagesForApi = systemMessage ? [systemMessage, ...recentMessages] : recentMessages

  const controller = new AbortController()
  res.once('close', () => controller.abort())

  // 上游鉴权失败时仍可返回 JSON，收到首段正文后再发送 SSE 响应头。
  const stream = await chatWithAI(messagesForApi, controller.signal)
  let fullContent = ''

  try {
    for await (const content of readChatContent(stream)) {
      const delta = { content }
      const chunk = { choices: [{ delta }] }
      if (!fullContent) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('Connection', 'keep-alive')
        delta.role = 'assistant'
        chunk.conversationId = conversation._id
      }
      fullContent += content
      res.write(`data: ${JSON.stringify(chunk)}\n\n`)
    }
    if (!fullContent.trim()) throw new Error('AI 回复为空')
  } catch {
    if (res.destroyed) return
    if (!res.headersSent) return sendResponse(res, 502, 'AI聊天服务暂时不可用')
    return res.destroy()
  }

  try {
    conversation.messages.push({ role: 'assistant', content: fullContent })
    await conversation.save()
  } catch (error) {
    console.error('保存对话失败', error.name)
  }
  res.end('data: [DONE]\n\n')
}

// 获取对话列表
export const getConversations = async (req, res) => {
  const userId = req.user.id

  const conversations = await AiConversation.find({ userId: userId }).sort({ updatedAt: -1 })

  const conversationList = conversations.map((conv) => ({
    _id: conv._id,
    userId: conv.userId,
    title: conv.title,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
  }))

  return sendResponse(res, 200, '获取对话列表成功', { conversationList })
}

// 获取单个对话历史
export const getConversationHistory = async (req, res) => {
  const userId = req.user.id
  const conversationId = req.params.id

  const conversation = await AiConversation.findOne({ _id: conversationId, userId: userId })
  if (!conversation) {
    return sendResponse(res, 404, '对话未找到')
  }

  const userMessages = conversation.messages.filter((msg) => msg.role !== 'system')

  return sendResponse(res, 200, '获取对话历史成功', { userMessages })
}

// 重命名对话
export const renameConversation = async (req, res) => {
  const { title } = req.body
  const conversationId = req.params.id
  const userId = req.user.id

  // 验证标题不能为空
  if (!title || typeof title !== 'string' || title.trim() === '') {
    return sendResponse(res, 400, '标题不能为空')
  }

  // 验证标题长度
  if (title.trim().length > 50) {
    return sendResponse(res, 400, '标题长度不能超过50个字符')
  }

  try {
    const conversation = await AiConversation.findOne({ _id: conversationId, userId: userId })
    if (!conversation) {
      return sendResponse(res, 404, '对话未找到')
    }

    // 更新标题
    conversation.title = title.trim()
    await conversation.save()

    return sendResponse(res, 200, '标题修改成功', {
      conversation: {
        _id: conversation._id,
        title: conversation.title,
        updatedAt: conversation.updatedAt,
      },
    })
  } catch (error) {
    console.error('重命名对话标题失败:', error)
    return sendResponse(res, 500, '服务器内部错误')
  }
}

// 删除对话
export const deleteConversation = async (req, res) => {
  const conversationId = req.params.id
  const userId = req.user.id

  try {
    const conversation = await AiConversation.findOne({ _id: conversationId, userId: userId })
    if (!conversation) {
      return sendResponse(res, 404, '对话未找到')
    }

    // 删除对话
    await AiConversation.deleteOne({ _id: conversationId, userId: userId })

    return sendResponse(res, 200, '对话删除成功', {
      deletedConversationId: conversationId,
    })
  } catch (error) {
    console.error('删除对话失败:', error)
    return sendResponse(res, 500, '服务器内部错误')
  }
}
