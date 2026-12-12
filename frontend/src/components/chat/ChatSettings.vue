<template>
  <dialog
    ref="dialog"
    aria-labelledby="chat-settings-title"
    class="m-auto w-[min(92vw,25rem)] rounded-3xl bg-white text-[#0f1419] shadow-xl backdrop:bg-slate-950/40 dark:bg-[#101214] dark:text-white"
    @cancel.prevent="close"
    @click.self="close"
  >
    <form @submit.prevent="save" class="flex flex-col gap-5 p-5">
      <div class="flex items-center justify-between gap-3">
        <h2 id="chat-settings-title" class="text-xl font-bold">会话设置</h2>
        <button
          type="button"
          class="grid size-8 place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="关闭"
          @click="close"
        >
          <X :size="19" />
        </button>
      </div>
      <p class="-mt-3 truncate text-sm text-[#536471] dark:text-[#8b98a5]">
        {{ conversation.isGroup ? conversation.displayName : '@' + conversation.username }}
      </p>
      <label v-if="!conversation.isGroup" class="flex flex-col gap-2">
        <span class="font-semibold">备注名</span>
        <input
          v-model="nickname"
          maxlength="30"
          class="dark:border-borderDark rounded-xl border border-gray-300 px-3 py-2 outline-[#1d9bf0]"
          placeholder="仅自己可见，留空恢复默认"
        />
      </label>
      <label class="flex items-center justify-between gap-3">
        <span class="font-semibold">置顶会话</span>
        <input v-model="sticky" type="checkbox" class="size-5 accent-[#0877c3]" />
      </label>
      <label class="flex items-center justify-between gap-3">
        <span class="flex min-w-0 flex-col gap-1"
          ><span class="font-semibold">消息免打扰</span
          ><span class="text-sm text-[#536471] dark:text-[#8b98a5]">此会话的未读消息不计入导航角标</span></span
        >
        <input v-model="muted" type="checkbox" class="size-5 shrink-0 accent-[#0877c3]" />
      </label>
      <p v-if="error" role="alert" class="text-sm text-red-500">{{ error }}</p>
      <button
        type="submit"
        class="rounded-full bg-[#0877c3] py-2.5 font-bold text-white disabled:opacity-50"
        :disabled="busy"
      >
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </form>
  </dialog>
</template>
<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted, ref } from 'vue'

import { saveChatSettings } from '@/api'
import { useChatStore, useUserStore } from '@/stores'
import type { Conversation } from '@/types'

const props = defineProps<{ conversation: Conversation }>()
const emit = defineEmits<{ close: [] }>()
const chat = useChatStore()
const user = useUserStore()
const dialog = ref<HTMLDialogElement>()
const nickname = ref(props.conversation.peerNickname || '')
const sticky = ref(props.conversation.isSticky)
const muted = ref(props.conversation.isMuted)
const busy = ref(false)
const error = ref('')
function close() {
  if (!busy.value) emit('close')
}
async function save() {
  if (busy.value) return
  busy.value = true
  const account = user.user?._id
  try {
    const { conversation } = await saveChatSettings(props.conversation._id, {
      isSticky: sticky.value,
      isMuted: muted.value,
      peerNickname: props.conversation.isGroup ? undefined : nickname.value.trim(),
    })
    if (user.user?._id === account) chat.applyConversation(conversation)
    emit('close')
  } catch {
    error.value = '保存失败，请重试'
  } finally {
    busy.value = false
  }
}
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>
