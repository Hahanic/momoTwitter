<template>
  <section class="flex h-full min-h-0 flex-col" aria-label="对话列表">
    <header class="flex h-[68px] shrink-0 items-center justify-between px-4">
      <div class="flex items-center gap-2">
        <RouterLink
          v-if="isMobile"
          to="/home"
          class="grid size-9 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="返回首页"
          ><ArrowLeft :size="21"
        /></RouterLink>
        <h1 class="text-[21px] font-extrabold">私信</h1>
      </div>
      <button
        class="grid size-10 place-items-center rounded-full transition-colors hover:bg-[#eff3f4] dark:hover:bg-[#202327]"
        :aria-label="groupOnly ? '新建群聊' : '新私信'"
        :title="groupOnly ? '新建群聊' : '新私信'"
        @click="emit('compose')"
      >
        <SquarePen :size="21" />
      </button>
    </header>
    <div class="border-borderWhite dark:border-borderDark flex shrink-0 gap-1 border-b px-3">
      <button
        v-for="tab in tabs"
        :key="tab.title"
        class="relative flex-1 cursor-pointer py-2.5 text-sm font-semibold"
        :class="selected(tab) ? 'text-[#0f1419] dark:text-white' : 'text-[#536471] dark:text-[#8b98a5]'"
        :aria-pressed="selected(tab)"
        @click="switchFilter(tab.filter)"
      >
        {{ tab.title }}
        <span
          v-if="selected(tab)"
          class="absolute inset-x-0 bottom-0 mx-auto h-[3px] w-10 rounded-full bg-[#1d9bf0]"
        ></span>
      </button>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
      <ul v-if="filtered.length">
        <li v-for="conv in filtered" :key="conv._id">
          <button
            class="relative flex w-full min-w-0 items-start gap-3 px-4 py-4 text-left transition-colors"
            :class="
              conv._id === activeId ? 'bg-[#eff7fc] dark:bg-[#101b24]' : 'hover:bg-[#f7f9f9] dark:hover:bg-[#16181c]'
            "
            :aria-current="conv._id === activeId ? 'page' : undefined"
            @click="emit('open', conv._id)"
          >
            <span
              v-if="conv._id === activeId"
              class="absolute inset-y-0 right-0 w-[3px] rounded-l-full bg-[#1d9bf0]"
            ></span>
            <span class="relative size-12 shrink-0">
              <span
                v-if="conv.isGroup && !conv.displayAvatar"
                class="grid size-full place-items-center rounded-full bg-sky-100 text-sky-600 dark:bg-sky-950 dark:text-sky-400"
                ><UsersRound :size="23"
              /></span>
              <img v-else :src="conv.displayAvatar || '/cat.svg'" class="size-full rounded-full object-cover" alt="" />
              <span
                v-if="conv.peerId && chat.onlineUserIds.has(conv.peerId)"
                class="absolute right-0 bottom-0 size-3.5 rounded-full border-2 border-white bg-[#16b57d] dark:border-black"
                role="img"
                aria-label="在线"
              ></span>
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5">
                <span class="truncate text-[15px] font-bold">{{ conv.displayName }}</span>
                <Pin v-if="conv.isSticky" aria-label="置顶" :size="13" class="shrink-0 text-[#687780]" />
                <BellOff v-if="conv.isMuted" aria-label="免打扰" :size="13" class="shrink-0 text-[#687780]" />
                <time class="ml-auto shrink-0 text-xs text-[#536471] dark:text-[#8b98a5]">{{
                  formatDate(conv.lastMessageAt)
                }}</time>
              </span>
              <span class="mt-1 flex items-center gap-2">
                <span
                  class="flex-1 truncate text-sm"
                  :class="conv.unreadCount && !conv.isMuted ? 'font-medium' : 'text-[#536471] dark:text-[#8b98a5]'"
                >
                  <template v-if="chat.drafts[conv._id]"
                    ><span class="text-[#1689d5] dark:text-sky-400">草稿 · </span>{{ chat.drafts[conv._id] }}</template
                  >
                  <template v-else-if="outgoing.has(conv._id)"
                    ><span class="text-[#1689d5] dark:text-sky-400"
                      >{{ statusLabels[outgoing.get(conv._id)!.status] }} · </span
                    >{{ outgoing.get(conv._id)?.content }}</template
                  >
                  <template v-else>{{
                    conv.lastMessageSnippet || (conv.isGroup ? '群聊已创建' : '尚未发送消息')
                  }}</template>
                </span>
                <span
                  v-if="conv.unreadCount > 0"
                  class="min-w-5 shrink-0 rounded-full px-1.5 text-center text-xs leading-5 font-semibold text-white tabular-nums"
                  :class="conv.isMuted ? 'bg-[#657681]' : 'bg-[#0877c3]'"
                  :aria-label="conv.unreadCount >= 100 ? '超过 99 条未读' : conv.unreadCount + ' 条未读'"
                  >{{ conv.unreadCount >= 100 ? '99+' : conv.unreadCount }}</span
                >
              </span>
            </span>
          </button>
        </li>
      </ul>
      <div
        v-else-if="!chat.isLoadingConversations && !chat.listError && chat.listLoaded && !chat.listCursor"
        class="px-6 pt-16 text-center"
      >
        <component
          :is="groupOnly ? UsersRound : Mail"
          class="mx-auto text-[#536471] dark:text-[#8b98a5]"
          :size="34"
          :stroke-width="1.6"
        />
        <h2 class="mt-4 text-lg font-bold">
          {{ unreadOnly ? '暂无未读消息' : groupOnly ? '还没有群聊' : '还没有私信' }}
        </h2>
        <p v-if="!unreadOnly" class="mx-auto mt-2 max-w-[16rem] text-sm text-[#536471] dark:text-[#8b98a5]">
          {{ groupOnly ? '邀请好友，一起聊聊感兴趣的话题。' : '搜索用户名，开启第一段对话。' }}
        </p>
        <button
          v-if="!unreadOnly"
          class="mt-5 rounded-full bg-[#0877c3] px-5 py-2.5 text-sm font-bold text-white"
          @click="emit('compose')"
        >
          {{ groupOnly ? '新建群聊' : '写私信' }}
        </button>
      </div>
      <div
        v-if="chat.isLoadingConversations || (!chat.listLoaded && !chat.listError)"
        class="flex items-center justify-center gap-2 p-6 text-sm text-gray-500"
        role="status"
      >
        <LoaderCircle :size="17" class="animate-spin" />加载对话中
      </div>
      <div v-else-if="chat.listError" class="p-5 text-center text-sm" role="alert">
        {{ chat.listError }}<button class="ml-2 text-[#1d9bf0]" @click="chat.fetchConversations()">重试</button>
      </div>
      <button
        v-else-if="chat.listCursor"
        class="block w-full p-4 text-sm text-[#1689d5]"
        @click="chat.fetchConversations(true)"
      >
        {{ filtered.length ? '加载更多对话' : groupOnly ? '继续查找群聊' : '继续查找未读消息' }}
      </button>
    </div>
  </section>
</template>
<script setup lang="ts">
import { ArrowLeft, BellOff, LoaderCircle, Mail, Pin, SquarePen, UsersRound } from 'lucide-vue-next'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useChatStore } from '@/stores'
import { formatDate } from '@/utils'

const props = defineProps<{ isMobile: boolean; activeId: string; groupOnly: boolean }>()
const emit = defineEmits<{ open: [id: string]; compose: [] }>()
const chat = useChatStore()
const router = useRouter()
const route = useRoute()
const tabs = [
  { title: '全部', filter: '' },
  { title: '未读', filter: 'unread' },
  { title: '群聊', filter: 'groups' },
]
const unreadOnly = computed(() => route.query.filter === 'unread')
const statusLabels = { sending: '发送中', unconfirmed: '待确认', failed: '发送失败' }
const outgoing = computed(() => new Map(chat.outbox.map((m) => [m.conversationId, m])))
const filtered = computed(() =>
  chat.conversationList.filter((c) => (props.groupOnly ? c.isGroup : unreadOnly.value ? c.unreadCount > 0 : true))
)
const selected = (tab: { filter: string }) => tab.filter === (route.query.filter || '')
function switchFilter(filter: string) {
  void router.replace({ path: route.path, query: filter ? { filter } : {} })
}
</script>
