<template>
  <div class="relative min-h-0 flex-1">
    <div
      ref="scroller"
      class="chat-scroll flex h-full flex-col overflow-y-auto overscroll-contain px-3 sm:px-5"
      role="log"
      aria-label="聊天记录"
      aria-live="polite"
      :aria-busy="thread?.syncing"
      @scroll.passive="onScroll"
    >
      <div
        v-if="!thread || (!thread.loaded && thread.syncing)"
        class="flex flex-1 items-center justify-center gap-2 text-sm text-slate-500"
      >
        <LoaderCircle :size="20" class="animate-spin" />正在加载消息
      </div>
      <div
        v-else-if="thread.error && !thread.loaded && !messages.length && !pending.length"
        class="flex flex-1 flex-col items-center justify-center gap-3"
      >
        <p role="alert" class="text-sm text-slate-500">{{ thread.error }}</p>
        <button class="font-medium text-[#1d9bf0]" @click="chat.syncThread(id)">重新加载</button>
      </div>
      <template v-else>
        <div
          v-if="!messages.length && !pending.length"
          class="flex flex-1 flex-col items-center justify-center text-center"
        >
          <div
            v-if="conversation.isGroup"
            class="grid size-16 place-items-center rounded-full bg-sky-100 text-sky-600 dark:bg-sky-950 dark:text-sky-400"
          >
            <UsersRound :size="30" />
          </div>
          <img
            v-else
            :src="conversation.displayAvatar || '/cat.svg'"
            class="size-16 rounded-full object-cover"
            alt=""
          />
          <p class="mt-3 max-w-full truncate text-xl font-bold">{{ conversation.displayName }}</p>
          <p class="mt-1 text-sm text-[#536471] dark:text-[#8b98a5]">
            {{ conversation.isGroup ? '发一条消息，和大家打个招呼' : '发条消息，开始你们的对话' }}
          </p>
        </div>
        <div v-else class="mt-auto py-4">
          <button
            v-if="thread.nextCursor"
            class="mx-auto mb-3 block py-1 text-sm text-[#1d9bf0]"
            :disabled="thread.loadingOlder || thread.syncing"
            @click="loadOlder"
          >
            {{ thread.olderError ? '加载失败，点击重试' : thread.loadingOlder ? '正在加载…' : '查看更早消息' }}
          </button>
          <template v-for="(msg, index) in messages" :key="msg._id">
            <p v-if="newDay(index)" class="my-4 text-center text-xs text-[#536471] dark:text-[#8b98a5]">
              {{ dayLabel(msg.createdAt) }}
            </p>
            <div
              v-if="msg._id === dividerId"
              class="my-3 flex items-center gap-3 text-xs text-[#1689d5] dark:text-[#5cb6f4]"
            >
              <span class="h-px flex-1 bg-sky-500/25"></span>新消息<span class="h-px flex-1 bg-sky-500/25"></span>
            </div>
            <article
              :data-message-id="msg._id"
              class="mb-1 flex min-w-0 items-start gap-2"
              :class="[mine(msg) ? 'justify-end' : 'justify-start', separate(index) ? 'mt-4' : 'mt-1']"
            >
              <div v-if="!mine(msg)" class="size-8 shrink-0">
                <RouterLink v-if="separate(index) && msg.senderId" :to="'/profile/' + msg.senderId.username">
                  <img
                    :src="msg.senderId.avatarUrl || '/cat.svg'"
                    :alt="msg.senderId.displayName || msg.senderId.username"
                    class="size-8 rounded-full object-cover"
                  />
                </RouterLink>
              </div>
              <div class="flex max-w-[80%] min-w-0 flex-col" :class="mine(msg) ? 'items-end' : 'items-start'">
                <p
                  v-if="conversation.isGroup && !mine(msg) && separate(index)"
                  class="mb-1 max-w-full truncate text-xs text-[#536471] dark:text-[#8b98a5]"
                >
                  {{ msg.senderId?.displayName || msg.senderId?.username || '已注销用户' }}
                </p>
                <p
                  class="max-w-full rounded-[18px] px-4 py-2.5 text-[15px] leading-[1.5] wrap-anywhere whitespace-pre-wrap"
                  :class="
                    mine(msg)
                      ? 'rounded-br-[5px] bg-[#0877c3] text-white dark:bg-[#096ab0]'
                      : 'rounded-bl-[5px] bg-[#eff3f4] dark:bg-[#202327]'
                  "
                >
                  {{ msg.content || '[媒体消息]' }}
                </p>
                <div
                  v-if="separate(index + 1)"
                  class="mt-1 flex items-center gap-1 px-1 text-xs text-[#536471] dark:text-[#8b98a5]"
                >
                  <time :datetime="msg.createdAt">{{ clock.format(new Date(msg.createdAt)) }}</time>
                  <Check v-if="mine(msg)" :size="13" aria-label="已发送" />
                </div>
              </div>
            </article>
          </template>
          <article v-for="item in pending" :key="item.clientMessageId" class="mt-3 flex min-w-0 flex-col items-end">
            <p
              class="max-w-[80%] rounded-[18px] rounded-br-[5px] bg-[#e5f3ff] px-4 py-2.5 text-[15px] wrap-anywhere whitespace-pre-wrap text-[#075b94] dark:bg-[#062f48] dark:text-[#c5e4fc]"
            >
              {{ item.content }}
            </p>
            <div class="mt-1 flex flex-wrap items-center justify-end gap-2 text-xs" role="status">
              <span v-if="item.status === 'sending'" class="text-gray-500">发送中…</span>
              <template v-else>
                <span class="text-red-600 dark:text-red-400">{{ item.error || '暂未确认' }}</span>
                <button
                  class="py-1 font-semibold text-[#1d9bf0] disabled:opacity-50"
                  :disabled="chat.connection !== 'ready'"
                  @click="chat.retryMessage(id, item.clientMessageId)"
                >
                  重试
                </button>
                <button
                  class="py-1 text-gray-500 dark:text-gray-400"
                  @click="chat.confirmMessage(id, item.clientMessageId)"
                >
                  移除提示
                </button>
              </template>
            </div>
          </article>
        </div>
      </template>
    </div>
    <div
      v-if="thread?.error && (thread.loaded || messages.length || pending.length)"
      class="absolute inset-x-0 top-2 flex justify-center"
    >
      <button
        class="rounded-full bg-red-50 px-4 py-2 text-sm text-red-700 shadow-sm dark:bg-red-950 dark:text-red-200"
        @click="chat.syncThread(id)"
      >
        同步失败，点击重试
      </button>
    </div>
    <button
      v-if="showJump"
      type="button"
      class="border-borderWhite dark:border-borderDark absolute right-4 bottom-3 flex min-h-10 items-center gap-1.5 rounded-full border bg-white px-3 text-sm font-medium text-[#0877c3] shadow-md dark:bg-[#16181c] dark:text-[#5cb6f4]"
      :disabled="jumping"
      aria-label="定位未读或最新消息"
      @click="jump"
    >
      <LoaderCircle v-if="jumping" :size="16" class="animate-spin" />
      <ArrowUp v-else-if="unreadAbove" :size="16" /><ArrowDown v-else :size="16" />
      {{
        conversation.unreadCount
          ? (conversation.unreadCount >= 100 ? '99+' : conversation.unreadCount) + ' 条未读'
          : '回到最新'
      }}
    </button>
  </div>
</template>
<script setup lang="ts">
import { ArrowDown, ArrowUp, Check, LoaderCircle, UsersRound } from 'lucide-vue-next'
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'

import { useChatStore, useUserStore } from '@/stores'
import type { ChatMessage, Conversation } from '@/types'

const props = defineProps<{ id: string; conversation: Conversation; paused: boolean }>()
const chat = useChatStore()
const user = useUserStore()
const thread = computed(() => chat.threads.get(props.id))
const pending = computed(() => chat.outbox.filter((m) => m.conversationId === props.id))
const messages = computed(() => thread.value?.messages || [])
const scroller = ref<HTMLElement>()
const dividerId = ref<string>()
const atBottom = ref(true)
const unreadAbove = ref(false)
const jumping = ref(false)
const showJump = computed(() => thread.value?.loaded && (!atBottom.value || unreadAbove.value))
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const day = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
const mine = (msg: ChatMessage) => msg.senderId?._id === user.user?._id
function newDay(i: number) {
  return (
    !i ||
    new Date(messages.value[i - 1].createdAt).toDateString() !== new Date(messages.value[i].createdAt).toDateString()
  )
}
function dayLabel(time: string) {
  const date = new Date(time)
  const today = new Date()
  if (today.toDateString() === date.toDateString()) return '今天'
  return (today.getFullYear() === date.getFullYear() ? '' : date.getFullYear() + '年') + day.format(date)
}
function separate(i: number) {
  const previous = messages.value[i - 1]
  const item = messages.value[i]
  return (
    !previous ||
    !item ||
    item._id === dividerId.value ||
    previous.senderId?._id !== item.senderId?._id ||
    Date.parse(item.createdAt) - Date.parse(previous.createdAt) > 5 * 60 * 1000 ||
    newDay(i)
  )
}

let active = false
let initialized = false
let loading = false
let readTimer: ReturnType<typeof setTimeout> | undefined
let resize: ResizeObserver | undefined
const viewed = new Set<string>()

function scrollBottom() {
  const el = scroller.value
  if (!el) return
  el.scrollTop = el.scrollHeight
  atBottom.value = true
  scheduleRead()
}

function messageNode(id: string) {
  return scroller.value?.querySelector<HTMLElement>('[data-message-id="' + id + '"]')
}

function scrollToUnread() {
  const first = props.conversation.firstUnreadId
  const row = first && messageNode(first)
  const el = scroller.value
  if (!row || !el) return false
  el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 44
  scheduleRead()
  return true
}

async function loadOlder() {
  const el = scroller.value
  if (!el || loading || !thread.value?.nextCursor || thread.value.syncing) return
  loading = true
  const anchor = el.querySelector<HTMLElement>('[data-message-id]')
  const top = anchor?.getBoundingClientRect().top
  try {
    await chat.loadMoreMessages(props.id)
    await nextTick()
    if (anchor && top !== undefined && active) el.scrollTop += anchor.getBoundingClientRect().top - top
  } finally {
    loading = false
    scheduleRead()
  }
}

async function jump() {
  if (jumping.value) return
  const first = props.conversation.firstUnreadId
  if (!first) return scrollBottom()
  jumping.value = true
  try {
    // 限制单次连续请求数，超长未读记录可分批继续向上定位。
    for (let i = 0; i < 5 && active && !messageNode(first) && thread.value?.nextCursor; i++) {
      await loadOlder()
      if (thread.value?.olderError) break
    }
    if (!scrollToUnread() && scroller.value) scroller.value.scrollTop = 0
  } finally {
    jumping.value = false
    scheduleRead()
  }
}

function onScroll() {
  const el = scroller.value
  if (!el || !active) return
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 36
  if (initialized && el.scrollTop <= 8 && !atBottom.value && !thread.value?.olderError && !jumping.value)
    void loadOlder()
  scheduleRead()
}

function scheduleRead() {
  clearTimeout(readTimer)
  readTimer = setTimeout(checkVisibility, 120)
}

function checkVisibility() {
  const el = scroller.value
  if (!active || !el || !el.isConnected || !el.clientHeight || chat.currentConversationId !== props.id) return
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 36
  const first = props.conversation.firstUnreadId
  const top = el.getBoundingClientRect().top
  const bottom = top + el.clientHeight
  const firstNode = first ? messageNode(first) : null
  const firstBox = firstNode?.getBoundingClientRect()
  unreadAbove.value = !!first && (!firstBox || firstBox.bottom - top < Math.min(48, firstBox.height * 0.6))
  if (
    !first ||
    !firstNode ||
    props.paused ||
    document.hidden ||
    !document.hasFocus() ||
    loading ||
    jumping.value ||
    !thread.value?.loaded ||
    thread.value.stale ||
    thread.value.syncing ||
    thread.value.error
  )
    return

  // 记录确实进入可视区的内容。跳过未见的消息时，不能把后面的可见消息直接当作已读位置。
  const start = messages.value.findIndex((m) => m._id === first)
  if (start < 0) return
  let through = ''
  for (let i = start; i < messages.value.length; i++) {
    const msg = messages.value[i]
    if (mine(msg)) continue
    const node = messageNode(msg._id)
    if (!node) break
    const box = node.getBoundingClientRect()
    const shown = Math.min(bottom, box.bottom) - Math.max(top, box.top)
    if (shown >= Math.min(48, box.height * 0.6) && shown > 0) viewed.add(msg._id)
    if (!viewed.has(msg._id)) break
    through = msg._id
  }
  if (through) void chat.markRead(props.id, through)
}

async function position() {
  await nextTick()
  if (!active || !thread.value?.loaded || thread.value.syncing || initialized) return
  initialized = true
  dividerId.value = props.conversation.firstUnreadId
  await nextTick()
  if (dividerId.value && !messageNode(dividerId.value)) await jump()
  else if (!scrollToUnread()) scrollBottom()
  onScroll()
}

watch(
  () => [
    thread.value?.loaded,
    thread.value?.syncing,
    thread.value?.error,
    props.paused,
    props.conversation.firstUnreadId,
    chat.connection,
  ],
  () => {
    void position()
    scheduleRead()
  },
  { flush: 'post' }
)

watch(
  () => messages.value[messages.value.length - 1]?._id,
  async () => {
    const follow = atBottom.value
    await nextTick()
    if (!active || !initialized || loading || jumping.value) return
    if (follow && !document.hidden && !props.paused) scrollBottom()
    else onScroll()
  }
)

function sent() {
  void nextTick(scrollBottom)
}
defineExpose({ sent })

function activate() {
  if (active) return
  active = true
  document.addEventListener('visibilitychange', scheduleRead)
  window.addEventListener('focus', scheduleRead)
  resize = new ResizeObserver(() => {
    if (initialized && atBottom.value && !jumping.value && !loading) scrollBottom()
    else scheduleRead()
  })
  if (scroller.value) resize.observe(scroller.value)
  void position()
  scheduleRead()
}
function deactivate() {
  active = false
  resize?.disconnect()
  clearTimeout(readTimer)
  document.removeEventListener('visibilitychange', scheduleRead)
  window.removeEventListener('focus', scheduleRead)
}
onMounted(activate)
onActivated(activate)
onDeactivated(deactivate)
onBeforeUnmount(deactivate)
</script>

<style scoped>
.chat-scroll {
  overflow-anchor: none;
  scrollbar-width: thin;
}
</style>
