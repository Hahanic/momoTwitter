<template>
  <footer
    class="border-borderWhite dark:border-borderDark border-t bg-white px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 dark:bg-black"
  >
    <form @submit.prevent="send" class="flex items-end gap-2">
      <div
        class="flex min-w-0 flex-1 items-end rounded-[22px] border border-transparent bg-[#eff3f4] focus-within:border-[#1d9bf0] focus-within:bg-transparent dark:bg-[#202327] dark:focus-within:bg-black"
      >
        <textarea
          ref="editor"
          v-model="draft"
          :aria-label="'发消息给 ' + recipient"
          :placeholder="'发消息给 ' + recipient"
          class="max-h-36 min-h-11 w-full resize-none bg-transparent px-4 py-2.5 leading-6 outline-none placeholder:text-[#687780] dark:placeholder:text-[#8b98a5]"
          rows="1"
          maxlength="5000"
          @keydown="onKey"
        ></textarea>
        <span v-if="draft.length >= 4500" class="pr-3 pb-3.5 text-xs text-gray-500 tabular-nums">{{
          5000 - draft.length
        }}</span>
      </div>
      <button
        type="submit"
        aria-label="发送"
        :disabled="!canSend"
        class="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#1d9bf0] text-white transition-colors hover:bg-[#1689d5] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Send :size="20" />
      </button>
    </form>
  </footer>
</template>

<script setup lang="ts">
import { Send } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'

import { useChatStore, useWindowStore } from '@/stores'

const props = defineProps<{ id: string; recipient: string }>()
const emit = defineEmits<{ sent: [] }>()
const chat = useChatStore()
const viewport = useWindowStore()
const editor = ref<HTMLTextAreaElement>()
const draft = computed({
  get: () => chat.drafts[props.id] || '',
  set: (text: string) => chat.setDraft(props.id, text),
})
const canSend = computed(
  () =>
    chat.connection === 'ready' &&
    chat.currentConversationId === props.id &&
    !!draft.value.trim() &&
    draft.value.length <= 5000
)

function resize() {
  const textarea = editor.value
  if (!textarea) return
  textarea.style.height = 'auto'
  textarea.style.height = textarea.scrollHeight + 'px'
}
onMounted(resize)
watch(draft, resize, { flush: 'post' })

function send() {
  if (canSend.value && chat.handleSendMessage(props.id, draft.value)) {
    emit('sent')
    editor.value?.focus({ preventScroll: true })
  }
}

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229 || viewport.isMobile) return
  event.preventDefault()
  if (!event.repeat) send()
}
</script>
