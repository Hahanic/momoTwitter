<template>
  <MessageProvider>
    <RouterView />
  </MessageProvider>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'

import MessageProvider from './components/common/MessageProvider.vue'
import { closeSocket, initSocket, reconnectSocket } from './socket'
import { useWindowStore, useUserStore, useThemeStore, usePostFeedStore } from './stores'

const windowStore = useWindowStore()
const userStore = useUserStore()
const postFeedStore = usePostFeedStore()
const route = useRoute()

// 初始化主题store
useThemeStore()

// 页面可见性变化处理函数
const handleVisibilityChange = () => {
  if (document.visibilityState === 'visible') {
    void userStore.ensureValidToken().then((valid) => {
      if (valid) void reconnectSocket()
    })
  }
}

// 恢复页面的滚动位置
watch(
  () => route.path,
  async (routePath) => {
    // 若不在主页帖子流，则移动端底部菜单一直保持显示
    if (routePath !== '/home') {
      windowStore.isShowTopNav = true
    }
    await nextTick(() => {
      // 主页帖子流
      if (routePath === '/home') {
        window.scrollTo({
          top: windowStore.homeScrollTop[postFeedStore.activeFeedType] || 0,
          behavior: 'auto',
        })
      }
      // 用户个人主页
      else if (['ProfilePosts', 'ProfileReplies', 'ProfileLikes', 'ProfileBookmarks'].includes(route.name as string)) {
        window.scrollTo({
          top: windowStore.userProfileScrollTop,
          behavior: 'auto',
        })
      }
      // 探索页
      else if (['ExploreForYou', 'ExploreSearchPosts', 'ExploreSearchUsers'].includes(route.name as string)) {
        window.scrollTo({
          top: windowStore.exploreScrollMap[route.name as string] || 0,
          behavior: 'auto',
        })
      }
      // 404页
      else if (['GlobalNotFound', 'ExploreNotFound'].includes(route.name as string)) {
        window.scrollTo({
          top: 0,
          behavior: 'auto',
        })
      }
    })
  }
)

let cleanupScrollListener: (() => void) | null = null

onMounted(async () => {
  cleanupScrollListener = windowStore.initializeScrollListener(route)

  // 添加页面可见性监听
  document.addEventListener('visibilitychange', handleVisibilityChange)

  window.addEventListener('online', reconnectSocket)
  watch(
    () => (userStore.isAuthenticated ? userStore.user?._id : null),
    async (id) => {
      closeSocket()
      if (!id) return
      await userStore.ensureValidToken()
      if (userStore.user?._id !== id || !userStore.accessToken) return
      initSocket(userStore.accessToken)
      void userStore.checkCurrentUser()
    },
    { immediate: true, flush: 'sync' }
  )
})

onUnmounted(() => {
  // 清理所有事件监听器
  if (cleanupScrollListener) {
    cleanupScrollListener()
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  window.removeEventListener('online', reconnectSocket)
  closeSocket()
})
</script>

<style></style>
