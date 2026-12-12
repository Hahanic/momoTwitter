<template>
  <dialog
    ref="modal"
    aria-labelledby="chat-picker-title"
    @cancel.prevent="close"
    @click.self="close"
    class="m-auto max-h-[92dvh] w-[min(94vw,29rem)] rounded-3xl bg-white text-[#0f1419] shadow-xl backdrop:bg-slate-950/40 dark:bg-[#101214] dark:text-[#e7e9ea]"
  >
    <form @submit.prevent="create" class="flex max-h-[90dvh] flex-col">
      <header class="flex items-center gap-3 px-4 pt-4 pb-3">
        <button
          type="button"
          class="grid size-9 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="关闭"
          @click="close"
        >
          <X :size="20" />
        </button>
        <h2 id="chat-picker-title" class="text-xl font-bold">{{ group ? '新建群聊' : '新私信' }}</h2>
        <button
          type="submit"
          :disabled="!canCreate"
          class="ml-auto rounded-full bg-[#0f1419] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
        >
          {{ submitting ? '正在打开…' : group ? '创建群聊' : '开始聊天' }}
        </button>
      </header>
      <div class="mx-5 flex rounded-full bg-[#eff3f4] p-1 text-sm dark:bg-[#202327]">
        <button
          type="button"
          v-for="mode in modes"
          :key="mode.label"
          :aria-pressed="mode.group === group"
          :disabled="submitting"
          @click="changeMode(mode.group)"
          class="flex flex-1 items-center justify-center gap-2 rounded-full py-2 font-semibold"
          :class="mode.group === group ? 'bg-white shadow-sm dark:bg-[#383d43]' : 'text-[#536471] dark:text-[#8b98a5]'"
        >
          <component :is="mode.icon" :size="17" />{{ mode.label }}
        </button>
      </div>
      <input
        v-if="group"
        v-model="name"
        :disabled="submitting"
        class="border-borderWhite dark:border-borderDark mx-5 mt-4 rounded-xl border px-3 py-2 outline-[#1d9bf0]"
        maxlength="50"
        aria-label="群聊名称"
        placeholder="群聊名称"
      />
      <label
        class="mx-5 mt-4 flex items-center gap-2 rounded-full bg-[#eff3f4] px-4 py-2.5 text-[#536471] ring-[#1d9bf0] focus-within:ring-2 dark:bg-[#202327] dark:text-[#8b98a5]"
      >
        <Search :size="19" /><input
          ref="searchBox"
          type="search"
          v-model="query"
          :disabled="submitting"
          aria-label="搜索用户"
          class="min-w-0 flex-1 bg-transparent text-base text-[#0f1419] outline-none placeholder:text-[#687780] dark:text-white dark:placeholder:text-[#8b98a5]"
          maxlength="50"
          placeholder="搜索昵称或 @用户名"
        />
      </label>
      <div v-if="selected.length" class="mx-5 mt-3 flex max-h-24 shrink-0 flex-wrap gap-1.5 overflow-y-auto">
        <button
          v-for="person in selected"
          :key="person._id"
          type="button"
          class="flex max-w-full items-center gap-2 rounded-full border border-[#1d9bf0]/50 px-2.5 py-1 text-sm"
          :aria-label="'移除 ' + person.username"
          :disabled="submitting"
          @click="toggle(person)"
        >
          <span class="truncate">{{ person.displayName || person.username }}</span><X
            :size="14"
            class="shrink-0 text-[#1d9bf0]"
          />
        </button>
      </div>
      <p v-if="error" class="px-5 pt-3 text-sm text-red-500" role="alert">{{ error }}</p>
      <div class="mt-3 min-h-28 flex-1 overflow-y-auto pb-3">
        <div v-if="loading" role="status" class="flex justify-center p-6">
          <LoaderCircle class="animate-spin text-[#1d9bf0]" :size="20" />
        </div>
        <div v-else-if="searchFailed" class="flex justify-center p-6 text-sm">
          <button type="button" class="text-[#1d9bf0]" @click="retry++">搜索失败，点击重试</button>
        </div>
        <p v-else-if="!results.length" class="px-4 py-7 text-center text-sm text-[#536471] dark:text-[#8b98a5]">
          {{
            query.trim()
              ? '没有找到匹配的用户'
              : group
                ? '选择 2 到 49 位成员，创建后可立即聊天'
                : '搜索你想私信的人，发送首条消息后对方才会收到提醒'
          }}
        </p>
        <button
          v-for="person in results"
          :key="person._id"
          type="button"
          :aria-pressed="chosen(person)"
          :disabled="submitting"
          @click="toggle(person)"
          class="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-black/[.04] dark:hover:bg-white/[.06]"
        >
          <img :src="person.avatarUrl || '/cat.svg'" class="size-10 shrink-0 rounded-full object-cover" alt="" />
          <span class="flex min-w-0 flex-1 flex-col"
            ><span class="truncate font-bold">{{ person.displayName || person.username }}</span>
            <span class="truncate text-sm text-[#536471] dark:text-[#8b98a5]">@{{ person.username }}</span>
          </span>
          <span
            :class="chosen(person) ? 'border-[#1d9bf0] bg-[#1d9bf0] text-white' : 'border-gray-400'"
            class="grid size-5 place-items-center rounded-full border"
          >
            <Check v-if="chosen(person)" :size="14" />
          </span>
        </button>
      </div>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { Check, LoaderCircle, Mail, Search, UsersRound, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { searchChatUsers } from '@/api'
import { useChatStore } from '@/stores'
import type { ChatUser } from '@/types'

const props = defineProps<{ initialGroup: boolean }>()
const emit = defineEmits<{ close: []; open: [id: string] }>()
const modes = [
  { label: '私信', group: false, icon: Mail },
  { label: '群聊', group: true, icon: UsersRound },
]
const modal = ref<HTMLDialogElement>()
const searchBox = ref<HTMLInputElement>()
const group = ref(props.initialGroup)
const chat = useChatStore()
const name = ref('')
const selected = ref<ChatUser[]>([])
const results = ref<ChatUser[]>([])
const query = ref('')
const loading = ref(false)
const submitting = ref(false)
const searchFailed = ref(false)
const retry = ref(0)
const error = ref('')
const chosen = (person: ChatUser) => selected.value.some((p) => p._id === person._id)
const canCreate = computed(
  () =>
    !submitting.value && (group.value ? name.value.trim() && selected.value.length >= 2 : selected.value.length === 1)
)
function close() {
  if (!submitting.value) emit('close')
}
function changeMode(next: boolean) {
  if (group.value === next) return
  group.value = next
  selected.value = selected.value.slice(0, 1)
  error.value = ''
}
function toggle(person: ChatUser) {
  error.value = ''
  if (chosen(person)) selected.value = selected.value.filter((p) => p._id !== person._id)
  else if (!group.value) selected.value = [person]
  else if (selected.value.length >= 49) error.value = '最多选择 49 位成员'
  else {
    selected.value.push(person)
    query.value = ''
    void nextTick(() => searchBox.value?.focus())
  }
}
watch([query, retry], ([value], _, cleanup) => {
  const term = value.trim()
  results.value = []
  searchFailed.value = false
  loading.value = !!term
  if (!term) return
  const ctrl = new AbortController()
  const timer = setTimeout(async () => {
    try {
      const { users } = await searchChatUsers(term, ctrl.signal)
      if (!ctrl.signal.aborted) results.value = users
    } catch {
      if (!ctrl.signal.aborted) searchFailed.value = true
    } finally {
      if (!ctrl.signal.aborted) loading.value = false
    }
  }, 220)
  cleanup(() => {
    clearTimeout(timer)
    ctrl.abort()
  })
})
async function create() {
  if (!canCreate.value) return
  submitting.value = true
  error.value = ''
  try {
    const id = await chat.createConversation(
      group.value
        ? { isGroup: true, groupName: name.value.trim(), participantIds: selected.value.map((p) => p._id) }
        : { isGroup: false, recipientId: selected.value[0]._id }
    )
    emit('open', id)
  } catch (e) {
    error.value = (e as Error).message || '打开会话失败，请重试'
  } finally {
    submitting.value = false
  }
}
onMounted(() => {
  modal.value?.showModal()
  searchBox.value?.focus()
})
onBeforeUnmount(() => modal.value?.close())
</script>
