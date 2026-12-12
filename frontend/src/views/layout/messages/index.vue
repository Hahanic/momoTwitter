<template>
  <main
    class="chat-shell border-borderWhite dark:border-borderDark flex h-[100dvh] min-w-0 overflow-hidden bg-white text-[#0f1419] sm:border-x dark:bg-black dark:text-[#e7e9ea]"
  >
    <div v-if="!user.isAuthenticated" class="m-auto flex max-w-xs flex-col items-center p-5 text-center">
      <Mail :size="36" class="text-[#1d9bf0]" />
      <h1 class="mt-4 text-2xl font-extrabold">登录后查看私信</h1>
      <button
        class="mt-5 rounded-full bg-[#0877c3] px-6 py-3 font-bold text-white"
        @click="router.push({ path: route.path, query: { ...route.query, modal: 'login' } })"
      >
        登录
      </button>
      <RouterLink to="/home" class="mt-4 text-sm text-gray-500">返回首页</RouterLink>
    </div>
    <template v-else>
      <div
        v-show="isLargeScreen || !id"
        class="border-borderWhite dark:border-borderDark flex min-w-0 flex-col md:w-[36%] md:shrink-0 md:border-r"
        :class="{ 'w-full': !isLargeScreen }"
      >
        <ConversationList
          class="min-h-0 flex-1"
          :isMobile="isMobile"
          :activeId="id"
          :groupOnly="groupOnly"
          @open="open"
          @compose="picking = true"
        />
        <button
          v-if="chat.connection !== 'ready' && !id"
          class="bg-[#eff3f4] p-3 text-sm dark:bg-[#202327]"
          @click="reconnectSocket"
        >
          {{ connectionLabel }}
        </button>
      </div>
      <div v-if="isLargeScreen && !id" class="flex flex-1 flex-col items-center justify-center px-8">
        <div class="max-w-xs">
          <h2 class="text-3xl font-extrabold">{{ groupOnly ? '群聊' : '选择一条私信' }}</h2>
          <p class="mt-2 text-[15px] leading-6 text-[#536471] dark:text-[#8b98a5]">
            {{ groupOnly ? '选择已有群聊，或者邀请好友创建新群。' : '从左侧选择对话，或发一条新私信。' }}
          </p>
          <button
            class="mt-6 flex items-center gap-2 rounded-full bg-[#0877c3] px-6 py-3 font-bold text-white transition-colors hover:bg-[#0864a3]"
            @click="picking = true"
          >
            <SquarePen :size="18" />{{ groupOnly ? '新建群聊' : '新私信' }}
          </button>
        </div>
      </div>
      <section v-else-if="id" :key="id" class="flex h-full min-w-0 flex-1 flex-col">
        <header
          class="border-borderWhite dark:border-borderDark flex h-[68px] shrink-0 items-center gap-3 border-b px-3"
        >
          <button
            class="grid size-9 shrink-0 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="返回对话列表"
            @click="backToList"
          >
            <ArrowLeft :size="21" />
          </button>
          <template v-if="conv">
            <div
              v-if="conv.isGroup && !conv.displayAvatar"
              class="grid size-10 shrink-0 place-items-center rounded-full bg-sky-100 text-sky-600 dark:bg-sky-950 dark:text-sky-400"
            >
              <UsersRound :size="21" />
            </div>
            <img
              v-else
              :src="conv.displayAvatar || '/cat.svg'"
              class="size-10 shrink-0 rounded-full object-cover"
              alt=""
            />
            <div class="min-w-0 flex-1">
              <h2 class="truncate text-base font-extrabold">{{ conv.displayName }}</h2>
              <p class="flex items-center gap-2 text-xs text-[#536471] dark:text-[#8b98a5]">
                <span v-if="conv.isGroup">{{ conv.memberCount }} 位成员</span>
                <RouterLink v-else-if="conv.username" class="truncate hover:underline" :to="'/profile/' + conv.username"
                  >@{{ conv.username }}</RouterLink
                >
                <span v-if="conv.peerId && chat.onlineUserIds.has(conv.peerId)" class="flex shrink-0 items-center gap-1"
                  ><span class="size-2 rounded-full bg-[#16b57d]"></span>在线</span
                >
              </p>
            </div>
            <button
              type="button"
              class="grid size-10 shrink-0 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="会话设置"
              title="会话设置"
              @click="settings = true"
            >
              <Settings2 :size="20" />
            </button>
          </template>
          <h2 v-else class="font-bold">私信</h2>
        </header>
        <div
          v-if="chat.connection !== 'ready'"
          role="status"
          class="flex flex-wrap items-center justify-center gap-2 bg-amber-50 p-2 text-center text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
        >
          <WifiOff v-if="chat.connection !== 'connecting'" :size="16" />
          {{ connectionLabel }}
          <button v-if="chat.connection !== 'connecting'" class="font-semibold underline" @click="reconnectSocket">
            重新连接
          </button>
        </div>
        <template v-if="conv">
          <ChatTimeline
            ref="timeline"
            :id="id"
            :conversation="conv"
            :paused="picking || settings || !!route.query.modal"
          />
          <ChatComposer :id="id" :recipient="conv.displayName" @sent="timeline?.sent()" />
          <ChatSettings v-if="settings" :conversation="conv" @close="settings = false" />
        </template>
        <div v-else-if="chat.threads.get(id)?.error" class="m-auto px-5 text-center" role="alert">
          <p>暂时无法打开这个对话</p>
          <button type="button" class="mt-3 text-[#1d9bf0]" @click="chat.syncThread(id)">重试</button>
        </div>
        <LoaderCircle v-else class="m-auto animate-spin text-[#1d9bf0]" aria-label="加载中" />
      </section>
      <ConversationPicker
        v-if="picking"
        :key="user.user?._id"
        :initialGroup="groupOnly"
        @close="picking = false"
        @open="open"
      />
    </template>
  </main>
</template>

<script setup lang="ts">
import { ArrowLeft, LoaderCircle, Mail, Settings2, SquarePen, UsersRound, WifiOff } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import ChatComposer from '@/components/chat/ChatComposer.vue'
import ChatSettings from '@/components/chat/ChatSettings.vue'
import ChatTimeline from '@/components/chat/ChatTimeline.vue'
import ConversationList from '@/components/chat/ConversationList.vue'
import ConversationPicker from '@/components/chat/ConversationPicker.vue'
import { reconnectSocket } from '@/socket'
import { useChatStore, useWindowStore, useUserStore } from '@/stores'

const chat = useChatStore()
const user = useUserStore()
const { isMobile, isLargeScreen } = storeToRefs(useWindowStore())
const router = useRouter()
const route = useRoute()
const active = ref(false)
const picking = ref(false)
const settings = ref(false)
const timeline = ref<InstanceType<typeof ChatTimeline>>()
const id = computed(() => (route.name === 'Messages' && typeof route.params.id === 'string' ? route.params.id : ''))
const conv = computed(() => chat.conversationsMap.get(id.value))
const groupOnly = computed(() => route.query.filter === 'groups')
const connectionLabel = computed(() =>
  chat.connection === 'connecting'
    ? '正在连接聊天服务…'
    : chat.connection === 'auth-error'
      ? '登录状态已过期，点击重连'
      : '连接已断开，草稿已保留'
)

function open(target: string) {
  picking.value = false
  const keep = groupOnly.value && chat.conversationsMap.get(target)?.isGroup
  void router.push({ name: 'Messages', params: { id: target }, query: keep ? { filter: 'groups' } : {} })
}
function backToList() {
  void router.replace({ path: '/messages', query: route.query.filter ? { filter: route.query.filter } : {} })
}

watch(
  [active, id, () => user.user?._id],
  ([visible, selected, account]) => {
    if (!visible || !account || route.name !== 'Messages') return
    settings.value = false
    void chat.selectConversation(selected || null)
  },
  { flush: 'sync' }
)

// 正常由首次握手载入列表。实时服务响应较慢或断开时，历史仍可走 HTTP 打开。
watch([active, () => user.isAuthenticated, () => chat.connection], ([visible, signedIn, state], _, cleanup) => {
  if (!visible || !signedIn || chat.listLoaded || chat.isLoadingConversations) return
  if (state !== 'connecting') {
    void chat.fetchConversations()
    return
  }
  const fallback = setTimeout(() => {
    if (!chat.listLoaded) void chat.fetchConversations()
  }, 800)
  cleanup(() => clearTimeout(fallback))
})

function activate() {
  active.value = true
}
function deactivate() {
  active.value = false
  picking.value = false
  settings.value = false
  void chat.selectConversation(null)
}
onMounted(activate)
onActivated(activate)
onDeactivated(deactivate)
onBeforeUnmount(deactivate)
</script>

<style scoped>
.chat-shell {
  width: 100%;
}
@media (min-width: 700px) {
  .chat-shell {
    width: min(38rem, calc(100vw - 6.5rem));
  }
}
@media (min-width: 970px) {
  .chat-shell {
    width: min(65rem, calc(100vw - 6.5rem));
  }
}
@media (min-width: 1320px) {
  .chat-shell {
    width: min(65rem, calc(100vw - 18.5rem));
  }
}
</style>
