import { io, type Socket } from 'socket.io-client'

import { useChatStore, useUserStore } from '@/stores'
import type { ChatEvent, Conversation } from '@/types'

let socket: Socket | null = null
let currentToken = ''
let account: string | undefined

export function closeSocket() {
  socket?.removeAllListeners()
  socket?.disconnect()
  socket = null
  currentToken = ''
  account = undefined
}

export function initSocket(token: string) {
  const user = useUserStore()
  const chat = useChatStore()
  if (socket && account !== user.user?._id) closeSocket()
  currentToken = token
  if (socket) return socket
  account = user.user?._id
  let handshakeToken: string
  const instance = io(import.meta.env.VITE_BASE_URL, {
    auth: (callback) => {
      handshakeToken = user.accessToken || currentToken
      callback({ token: handshakeToken })
    },
    transports: ['websocket'],
  })
  socket = instance
  let retried = false

  instance.on('connected', () => {
    retried = false
    void chat.connected()
  })
  instance.on('disconnect', () => chat.disconnected())
  instance.on('connect_error', async (error) => {
    chat.disconnected()
    if (!['AUTH_FAIL', 'NO_TOKEN'].includes(error.message)) return
    if (!retried) {
      retried = true
      const valid = await user.ensureValidToken(handshakeToken === user.accessToken)
      if (socket !== instance) return
      if (valid) {
        instance.connect()
        return
      }
    }
    chat.connection = 'auth-error'
  })
  instance.on('presence:init', ({ onlineUserIds }: { onlineUserIds: string[] }) => {
    chat.onlineUserIds = new Set(onlineUserIds)
  })
  instance.on('presence', ({ userId, status }: { userId: string; status: 'online' | 'offline' }) =>
    chat.updatePresence(userId, status)
  )
  const save = ({ conversation }: { conversation: Conversation }) => chat.applyConversation(conversation)
  instance.on('newConversation', save)
  instance.on('conversationRead', save)
  instance.on('conversationSettings', save)
  instance.on('newMessage', (event: ChatEvent) => chat.appendIncomingMessage(event))
  return instance
}

export async function reconnectSocket() {
  const user = useUserStore()
  if (!user.isAuthenticated || socket?.connected) return
  const chat = useChatStore()
  if (!(await user.ensureValidToken(chat.connection === 'auth-error'))) {
    chat.connection = user.isAuthenticated ? 'offline' : 'auth-error'
    return
  }
  if (user.accessToken) initSocket(user.accessToken).connect()
}

export function getSocket() {
  return socket
}
