import { defineStore } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'

import { useChatDrafts } from './chatDrafts'

import { createConversationAPI, getChatUnread, getConversation, getMessages, getMyConversations } from '@/api'
import { getSocket } from '@/socket'
import { useUserStore } from '@/stores'
import type {
  ChatEvent,
  ChatMessage,
  ChatThread,
  Conversation,
  CreateGroupChatPayload,
  CreatePrivateChatPayload,
} from '@/types'

function comparePosition(timeA: string, idA: string | undefined, timeB: string, idB?: string) {
  return (Date.parse(timeA) || 0) - (Date.parse(timeB) || 0) || (idA || '').localeCompare(idB || '')
}

const compareMessages = (a: ChatMessage, b: ChatMessage) => comparePosition(a.createdAt, a._id, b.createdAt, b._id)

function mergeMessages(thread: ChatThread, batch: ChatMessage[]) {
  if (!batch.length) return
  const last = thread.messages[thread.messages.length - 1]
  if (!last || compareMessages(last, batch[0]) < 0) {
    thread.messages.push(...batch)
    return
  }
  const byId = new Map(thread.messages.map((msg) => [msg._id, msg]))
  for (const msg of batch) byId.set(msg._id, msg)
  thread.messages = Array.from(byId.values()).sort(compareMessages)
}

export default defineStore('chat', () => {
  const user = useUserStore()
  const conversationsMap = reactive(new Map<string, Conversation>())
  const threads = reactive(new Map<string, ChatThread>())
  const onlineUserIds = ref(new Set<string>())
  const currentConversationId = ref<string | null>(null)
  const connection = ref<'connecting' | 'ready' | 'offline' | 'auth-error'>('connecting')
  const isLoadingConversations = ref(false)
  const listError = ref('')
  const listCursor = ref<string | null>(null)
  const listLoaded = ref(false)
  const extraUnread = reactive(new Map<string, number>())
  const pendingRequests = new Map<string, Promise<void>>()
  const local = useChatDrafts()
  const { drafts, outbox, setDraft, confirmMessage } = local
  const currentConversation = computed(() => conversationsMap.get(currentConversationId.value || ''))
  const currentThread = computed(() => threads.get(currentConversationId.value || ''))
  const conversationList = computed(() =>
    [...conversationsMap.values()].sort(
      (a, b) =>
        Number(b.isSticky) - Number(a.isSticky) || comparePosition(b.lastMessageAt, b._id, a.lastMessageAt, a._id)
    )
  )
  const unreadCount = computed(() => {
    let total = 0
    for (const c of conversationsMap.values()) if (!c.isMuted) total += c.unreadCount
    for (const [id, count] of extraUnread) if (!conversationsMap.has(id)) total += count
    return total
  })
  const unreadLabel = computed(() =>
    unreadCount.value > 99 ? '超过 99 条未读' : unreadCount.value ? unreadCount.value + ' 条未读' : ''
  )

  let generation = 0
  watch(
    () => user.user?._id,
    (account) => {
      generation++
      pendingRequests.clear()
      conversationsMap.clear()
      threads.clear()
      onlineUserIds.value.clear()
      extraUnread.clear()
      local.setAccount(account)
      currentConversationId.value = null
      listLoaded.value = false
      listCursor.value = null
      listError.value = ''
      isLoadingConversations.value = false
      connection.value = 'connecting'
    },
    { immediate: true, flush: 'sync' }
  )

  function singleFlight(key: string, load: () => Promise<void>) {
    const pending = pendingRequests.get(key)
    if (pending) return pending
    const task = load().finally(() => {
      if (pendingRequests.get(key) === task) pendingRequests.delete(key)
    })
    pendingRequests.set(key, task)
    return task
  }

  function threadFor(id: string) {
    if (!threads.has(id))
      threads.set(id, {
        messages: [],
        loaded: false,
        syncing: false,
        stale: false,
        loadingOlder: false,
        error: '',
        olderError: '',
        nextCursor: null,
        latestCursor: null,
        latestId: null,
      })
    return threads.get(id)!
  }

  function updatePresence(id: string, status: 'online' | 'offline') {
    if (status === 'online') onlineUserIds.value.add(id)
    else onlineUserIds.value.delete(id)
  }

  function missingLatest(thread: ChatThread, conv?: Conversation) {
    if (!conv?.lastMessageId || thread.latestId === conv.lastMessageId) return false
    const tail = thread.messages[thread.messages.length - 1]
    return !tail || comparePosition(conv.lastMessageAt, conv.lastMessageId, tail.createdAt, tail._id) > 0
  }

  function applyConversation(conv: Conversation) {
    const old = conversationsMap.get(conv._id)
    if (old) {
      const newerMessage =
        comparePosition(old.lastMessageAt, old.lastMessageId, conv.lastMessageAt, conv.lastMessageId) > 0
      const newerRead =
        comparePosition(old.lastReadAt, old.lastReadMessageId, conv.lastReadAt, conv.lastReadMessageId) > 0
      if (newerMessage || newerRead) {
        // 旧列表响应不能覆盖已经收到的推送。读位置与新消息交错时取一份新快照。
        if (
          newerMessage &&
          comparePosition(conv.lastReadAt, conv.lastReadMessageId, old.lastReadAt, old.lastReadMessageId) > 0
        ) {
          void refreshOne(conv._id).catch(() => {})
        }
        return
      }
    }
    conversationsMap.set(conv._id, conv)
    if (conv.peerId && conv.peerOnline !== undefined)
      updatePresence(conv.peerId, conv.peerOnline ? 'online' : 'offline')
    extraUnread.delete(conv._id)
    const thread = threads.get(conv._id)
    if (thread?.loaded && !thread.syncing && missingLatest(thread, conv)) {
      thread.stale = true
      if (currentConversationId.value === conv._id && connection.value === 'ready') void syncThread(conv._id)
    }
  }

  function refreshOne(id: string) {
    const owner = generation
    return singleFlight('meta:' + id, async () => {
      // 请求期间可能有更多首发消息到达。只在快照落后且等待期间收到新事件时追一轮。
      const latest = () => {
        const items = threads.get(id)?.messages
        return items?.[items.length - 1]
      }
      let requested
      do {
        requested = latest()?._id
        const { conversation } = await getConversation(id)
        if (generation !== owner) return
        applyConversation(conversation)
        const tail = latest()
        if (!tail || tail._id === conversation.lastMessageId) return
      } while (requested !== latest()?._id)
    })
  }

  function fetchConversations(more = false) {
    if (more && !listCursor.value) return Promise.resolve()
    const owner = generation
    const cursor = more ? listCursor.value : undefined
    return singleFlight('inbox', async () => {
      isLoadingConversations.value = true
      listError.value = ''
      try {
        const page = await getMyConversations(cursor || undefined)
        if (owner !== generation) return
        page.conversations.forEach(applyConversation)
        listCursor.value = page.nextCursor
        listLoaded.value = true
        if (!more) extraUnread.clear()
        if (!more && page.nextCursor) {
          const { unread } = await getChatUnread()
          if (owner !== generation) return
          const firstPage = new Set(page.conversations.map((c) => c._id))
          const totals = new Map(unread.map((item) => [item._id, item.unreadCount]))
          for (const [id, count] of totals) {
            if (!conversationsMap.has(id)) extraUnread.set(id, count)
          }
          for (const [id, conv] of conversationsMap) {
            if (
              !firstPage.has(id) &&
              (currentConversationId.value === id || (conv.isMuted ? 0 : conv.unreadCount) !== (totals.get(id) || 0))
            ) {
              void refreshOne(id).catch(() => {})
            }
          }
        }
      } catch {
        if (owner === generation) listError.value = '会话列表加载失败，请重试'
      } finally {
        if (owner === generation) isLoadingConversations.value = false
      }
    })
  }

  async function createConversation(params: CreatePrivateChatPayload | CreateGroupChatPayload) {
    const owner = generation
    const { conversation } = await createConversationAPI(params)
    if (owner !== generation) throw Error('当前账号已更改')
    applyConversation(conversation)
    return conversation._id
  }

  function mergeHistory(id: string, thread: ChatThread, items: ChatMessage[]) {
    mergeMessages(thread, items)
    if (!outbox.value.length) return
    for (const msg of items) {
      if (msg.senderId?._id === user.user?._id) confirmMessage(id, msg.clientMessageId)
    }
  }

  // 老页游标只在上翻时移动。重连使用独立的新消息游标，跨越多页时逐页补齐。
  function syncThread(id: string) {
    const owner = generation
    const thread = threadFor(id)
    return singleFlight('sync:' + id, async () => {
      thread.syncing = true
      thread.error = ''
      try {
        let lastGap: string | undefined
        do {
          thread.stale = false
          if (!conversationsMap.has(id)) await refreshOne(id)
          if (owner !== generation) return
          let after = thread.loaded ? thread.latestCursor : null
          do {
            const page = await getMessages(id, undefined, after || undefined)
            if (owner !== generation) return
            mergeHistory(id, thread, page.messages)
            if (!after) thread.nextCursor = page.nextCursor
            if (page.latestCursor) {
              thread.latestCursor = page.latestCursor
              thread.latestId = page.messages[page.messages.length - 1]?._id ?? null
            }
            after = after ? page.nextCursor : null
          } while (after)
          thread.loaded = true
          const tail = thread.messages[thread.messages.length - 1]
          const conv = conversationsMap.get(id)
          const gap = missingLatest(thread, conv) ? conv?.lastMessageId : tail?._id
          if (gap && gap !== thread.latestId) {
            if (lastGap === gap) throw Error('未能补齐历史')
            lastGap = gap
            thread.stale = true
          }
        } while (thread.stale && connection.value === 'ready')
      } catch {
        thread.stale = true
        thread.error = '消息加载失败，请重试'
      } finally {
        thread.syncing = false
      }
    })
  }

  async function selectConversation(id: string | null) {
    currentConversationId.value = id
    if (!id) return
    const thread = threadFor(id)
    if (!thread.loaded || thread.stale || thread.syncing || thread.error) await syncThread(id)
  }

  async function loadMoreMessages(id: string) {
    const thread = threadFor(id)
    if (!thread.nextCursor || thread.loadingOlder || thread.syncing) return
    const owner = generation
    thread.loadingOlder = true
    thread.olderError = ''
    try {
      const page = await getMessages(id, thread.nextCursor)
      if (owner !== generation) return
      mergeHistory(id, thread, page.messages)
      thread.nextCursor = page.nextCursor
    } catch {
      thread.olderError = '更早消息加载失败'
    } finally {
      thread.loadingOlder = false
    }
  }

  function disconnected() {
    connection.value = 'offline'
    onlineUserIds.value.clear()
    for (const thread of threads.values()) thread.stale = true
  }
  async function connected() {
    const owner = generation
    const recovering = connection.value !== 'connecting'
    connection.value = 'ready'
    // 连接断开时即使 HTTP 仍能加载历史，握手成功之前也可能再次漏收。
    if (recovering) for (const item of threads.values()) item.stale = true
    const active = currentConversationId.value
    const thread = active ? threads.get(active) : null
    if (active && thread?.stale) void syncThread(active)
    // 握手之前发出的 HTTP 快照可能已过期。以加入个人房间后的快照核对分页和消息位置。
    const pending = pendingRequests.get('inbox')
    if (pending) await pending
    if (generation === owner && connection.value === 'ready') await fetchConversations()
  }

  function appendIncomingMessage(event: ChatEvent) {
    const { message: msg, conversationId: id, previousMessageId, cursor, lastMessageSnippet } = event
    const thread = threadFor(id)
    const mine = msg.senderId?._id === user.user?._id
    if (mine) confirmMessage(id, msg.clientMessageId)
    const conv = conversationsMap.get(id)
    if (thread.messages.some((m) => m._id === msg._id)) {
      // 拉取历史可能抢先合入消息，仍需校准尚未前进的收件箱快照。
      if (!conv || comparePosition(msg.createdAt, msg._id, conv.lastMessageAt, conv.lastMessageId) > 0)
        void refreshOne(id).catch(() => fetchConversations())
      return
    }
    const gap = Boolean(previousMessageId && thread.latestId !== previousMessageId)
    if (thread.loaded && !thread.syncing && !thread.stale) {
      if (gap) {
        thread.stale = true
        if (currentConversationId.value === id) void syncThread(id)
      } else if (!thread.latestId || previousMessageId === thread.latestId) {
        thread.latestCursor = cursor
        thread.latestId = msg._id
      }
    }
    mergeMessages(thread, [msg])
    if (!thread.loaded && thread.messages.length > 30) thread.messages = thread.messages.slice(-30)
    if (!conv || (previousMessageId && previousMessageId !== conv.lastMessageId && conv.lastMessageId !== msg._id)) {
      void refreshOne(id).catch(() => fetchConversations())
      return
    }
    if (
      conv.lastMessageId === msg._id ||
      (conv.lastMessageId && comparePosition(msg.createdAt, msg._id, conv.lastMessageAt, conv.lastMessageId) <= 0)
    )
      return
    conv.lastMessageId = msg._id
    conv.lastMessageAt = msg.createdAt
    conv.lastMessageSnippet = lastMessageSnippet
    if (!mine && comparePosition(msg.createdAt, msg._id, conv.lastReadAt, conv.lastReadMessageId) > 0) {
      conv.firstUnreadId ??= msg._id
      conv.unreadCount = Math.min(100, conv.unreadCount + 1)
    }
  }

  async function markRead(id: string, messageId: string) {
    const socket = getSocket()
    const thread = threads.get(id)
    const conv = conversationsMap.get(id)
    if (
      id !== currentConversationId.value ||
      !socket?.connected ||
      connection.value !== 'ready' ||
      !thread?.loaded ||
      thread.stale ||
      thread.syncing ||
      thread.error ||
      !conv?.firstUnreadId
    )
      return
    const first = thread.messages.findIndex((m) => m._id === conv.firstUnreadId)
    const end = thread.messages.findIndex((m) => m._id === messageId)
    if (first < 0 || end < first || thread.messages[end]?.senderId?._id === user.user?._id) return
    const owner = generation
    await singleFlight('read:' + id, async () => {
      try {
        const ack = await socket.timeout(6000).emitWithAck('markRead', { conversationId: id, messageId })
        if (owner === generation && ack?.ok) applyConversation(ack.conversation)
      } catch {
        // 未确认时保持未读，下一次可见或重连后再同步。
      }
    })
  }

  async function deliver(clientMessageId: string) {
    const item = outbox.value.find((m) => m.clientMessageId === clientMessageId)
    const socket = getSocket()
    if (!item || !socket?.connected || connection.value !== 'ready') return
    const owner = generation
    item.status = 'sending'
    item.error = ''
    local.save()
    try {
      const result = await socket.timeout(10000).emitWithAck('sendMessage', {
        conversationId: item.conversationId,
        content: item.content,
        clientMessageId,
      })
      if (owner !== generation) return
      if (result?.ok) {
        appendIncomingMessage(result)
        return
      }
      item.status = result?.code >= 500 ? 'unconfirmed' : 'failed'
      item.error = result?.message || '发送失败'
    } catch {
      item.status = 'unconfirmed'
      item.error = '暂未确认'
    } finally {
      if (owner === generation) local.save()
    }
  }

  function handleSendMessage(id: string, raw: string) {
    const content = raw.trim()
    if (!content || content.length > 5000 || !id || currentConversationId.value !== id || !conversationsMap.has(id))
      return false
    if (connection.value !== 'ready' || !getSocket()?.connected) return false
    const key = local.queueMessage(id, content)
    void deliver(key)
    return true
  }

  function retryMessage(id: string, clientMessageId: string) {
    const item = outbox.value.find((m) => m.conversationId === id && m.clientMessageId === clientMessageId)
    if (item && item.status !== 'sending' && currentConversationId.value === id) void deliver(clientMessageId)
  }

  return {
    conversationsMap,
    threads,
    currentConversationId,
    currentConversation,
    currentThread,
    conversationList,
    connection,
    onlineUserIds,
    unreadCount,
    unreadLabel,
    isLoadingConversations,
    listError,
    listCursor,
    listLoaded,
    drafts,
    outbox,
    setDraft,
    confirmMessage,
    handleSendMessage,
    retryMessage,
    markRead,
    applyConversation,
    appendIncomingMessage,
    fetchConversations,
    selectConversation,
    syncThread,
    loadMoreMessages,
    createConversation,
    updatePresence,
    connected,
    disconnected,
  }
})
