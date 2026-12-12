import axiosInstance from './axiosInstance'

import type {
  ChatUser,
  Conversation,
  ConversationResponse,
  CreatePrivateChatPayload,
  CreateGroupChatPayload,
  MessagePage,
} from '@/types'

export const getMyConversations = (
  cursor?: string
): Promise<{ conversations: Conversation[]; nextCursor: string | null }> =>
  axiosInstance.get('/chat', { params: { cursor } })

export const getConversation = (id: string): Promise<ConversationResponse> =>
  axiosInstance.get(`/chat/${encodeURIComponent(id)}`)

export const getChatUnread = (): Promise<{ unread: Array<{ _id: string; unreadCount: number }> }> =>
  axiosInstance.get('/chat/unread')

export const saveChatSettings = (
  id: string,
  settings: Pick<Conversation, 'isSticky' | 'isMuted' | 'peerNickname'>
): Promise<ConversationResponse> => axiosInstance.patch(`/chat/${encodeURIComponent(id)}/settings`, settings)

export const searchChatUsers = (q: string, signal?: AbortSignal): Promise<{ users: ChatUser[] }> =>
  axiosInstance.get('/chat/recipients', { params: { q }, signal })

export const createConversationAPI = (
  data: CreateGroupChatPayload | CreatePrivateChatPayload
): Promise<ConversationResponse> => axiosInstance.post('/chat', data)

export const getMessages = (id: string, cursor?: string, after?: string): Promise<MessagePage> =>
  axiosInstance.get(`/chat/${encodeURIComponent(id)}/messages`, { params: { cursor, after } })
