export interface ChatUser {
  _id: string
  username: string
  displayName?: string
  avatarUrl?: string
}

export interface Conversation {
  _id: string
  isGroup: boolean
  memberCount: number
  lastMessageSnippet: string
  lastMessageAt: string
  lastMessageId?: string
  unreadCount: number
  firstUnreadId?: string
  lastReadAt: string
  lastReadMessageId?: string
  isSticky: boolean
  isMuted: boolean
  peerNickname?: string
  displayName: string
  displayAvatar?: string
  username: string
  peerId: string | null
  peerOnline?: boolean
}

export interface ChatMessage {
  _id: string
  clientMessageId?: string
  conversationId: string
  senderId: ChatUser | null
  content: string
  media?: Array<{ type: string; url: string }>
  createdAt: string
  updatedAt: string
}

export interface ChatEvent {
  conversationId: string
  message: ChatMessage
  cursor: string
  previousMessageId: string | null
  lastMessageSnippet: string
}

export interface OutgoingMessage {
  clientMessageId: string
  conversationId: string
  content: string
  createdAt: string
  status: 'sending' | 'unconfirmed' | 'failed'
  error?: string
}

export interface CreatePrivateChatPayload {
  isGroup: false
  recipientId: string
}

export interface CreateGroupChatPayload {
  isGroup: true
  groupName: string
  groupAvatar?: string
  participantIds: string[]
}

export interface ConversationResponse {
  message: string
  conversation: Conversation
}

export interface MessagePage {
  messages: ChatMessage[]
  nextCursor: string | null
  latestCursor: string | null
}

export interface ChatThread {
  messages: ChatMessage[]
  loaded: boolean
  syncing: boolean
  stale: boolean
  loadingOlder: boolean
  error: string
  olderError: string
  nextCursor: string | null
  latestCursor: string | null
  latestId: string | null
}
