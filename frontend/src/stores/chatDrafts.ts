import { ref } from 'vue'

import type { OutgoingMessage } from '@/types'

export function messageId() {
  // 在非 HTTPS 的局域网开发环境也可用。
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

// 仅在当前标签页保留未发送的内容。按账号及会话隔离，退出时清除。
export function useChatDrafts() {
  const drafts = ref<Record<string, string>>({})
  const outbox = ref<OutgoingMessage[]>([])
  let storageKey = ''

  function save() {
    if (!storageKey) return
    try {
      if (outbox.value.length || Object.keys(drafts.value).length) {
        sessionStorage.setItem(storageKey, JSON.stringify({ drafts: drafts.value, outbox: outbox.value }))
      } else sessionStorage.removeItem(storageKey)
    } catch {
      // 禁用浏览器存储时，仍保留本次会话中的待发内容。
    }
  }

  function setAccount(userId?: string) {
    drafts.value = {}
    outbox.value = []
    save()
    storageKey = userId ? 'chat:outbox:' + userId : ''
    if (!storageKey) return
    try {
      const raw = sessionStorage.getItem(storageKey)
      if (!raw) return
      const data = JSON.parse(raw)
      drafts.value = data.drafts || {}
      outbox.value = data.outbox.map((item: OutgoingMessage) => ({
        ...item,
        status: item.status === 'sending' ? 'unconfirmed' : item.status,
      }))
    } catch {
      save()
    }
  }

  function setDraft(id: string, value: string) {
    if (value) drafts.value[id] = value
    else delete drafts.value[id]
    save()
  }

  function queueMessage(conversationId: string, content: string) {
    const item: OutgoingMessage = {
      clientMessageId: messageId(),
      conversationId,
      content,
      createdAt: new Date().toISOString(),
      status: 'sending',
    }
    outbox.value.push(item)
    if (drafts.value[conversationId]?.trim() === content) delete drafts.value[conversationId]
    save()
    return item.clientMessageId
  }

  function confirmMessage(conversationId: string, id?: string) {
    if (!id) return
    const index = outbox.value.findIndex((m) => m.conversationId === conversationId && m.clientMessageId === id)
    if (index >= 0) {
      outbox.value.splice(index, 1)
      save()
    }
  }
  return { drafts, outbox, save, setAccount, setDraft, queueMessage, confirmMessage }
}
