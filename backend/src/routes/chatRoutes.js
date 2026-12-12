import express from 'express'

import {
  createConversation,
  getConversation,
  getMessages,
  getMyConversations,
  getUnread,
  searchRecipients,
  updateChatSettings,
} from '../controller/chat.js'
import { protectAuthRoute } from '../middleware/authMiddleware.js'
import { asyncHandler } from '../middleware/errorHandler.js'

const router = express.Router()
router.use(protectAuthRoute)
router.get('/', asyncHandler(getMyConversations))
router.post('/', asyncHandler(createConversation))
router.get('/recipients', asyncHandler(searchRecipients))
router.get('/unread', asyncHandler(getUnread))
router.patch('/:conversationId/settings', asyncHandler(updateChatSettings))
router.get('/:conversationId', asyncHandler(getConversation))
router.get('/:conversationId/messages', asyncHandler(getMessages))

export default router
