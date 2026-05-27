<template>
  <MainContainer>
    <!-- 移动端显示头像和图标 -->
    <header
      v-if="windowStore.isMobile"
      ref="headerRef"
      class="main-header dark:border-borderDark border-borderWhite sticky top-0 left-0 z-21 h-[3.2rem] w-full border-b-1 bg-white will-change-transform dark:bg-black"
    >
      <div class="relative flex h-full w-full items-center justify-center">
        <div @click="handleMobileMenuOpen" class="absolute left-0 flex h-full items-center justify-center p-4">
          <img
            :src="userStore.user?.avatarUrl || '/cat.svg'"
            :alt="userStore.user?.displayName"
            class="h-6 w-6 rounded-full object-cover"
          />
        </div>
        <div @click="scrollToTop">
          <img class="h-[2.5rem]" src="/warp.svg" />
        </div>
      </div>
    </header>
    <!-- tab -->
    <div
      ref="tabsRef"
      class="tab-bar dark:border-borderDark border-borderWhite sticky left-0 z-20 h-[3.2rem] w-full border-b-1 bg-white/80 backdrop-blur-lg will-change-transform dark:bg-black/80 dark:backdrop-blur-sm"
      :class="windowStore.isMobile ? 'top-[3.2rem]' : 'top-0'"
    >
      <!-- 常态标签 -->
      <div class="flex h-full w-full">
        <div
          class="transition-color flex h-full w-[50%] cursor-pointer items-center justify-center hover:bg-[#e7e7e8]/70 dark:hover:bg-[#181818]/90"
          :class="{ 'active-tab text-gray-900 dark:text-gray-100': postFeedStore.activeFeedType === 'forYou' }"
          @click="switchFeed('forYou')"
          @dblclick="refreshPosts"
        >
          <span class="tab-text-wrapper">{{ t('home.forYou') }}</span>
        </div>
        <div
          class="transition-color flex h-full w-[50%] cursor-pointer items-center justify-center hover:bg-[#e7e7e8]/70 dark:hover:bg-[#181818]/80"
          :class="{ 'active-tab text-gray-900 dark:text-gray-100': postFeedStore.activeFeedType === 'following' }"
          @click="switchFeed('following')"
          @dblclick="refreshPosts"
        >
          <span class="tab-text-wrapper">{{ t('home.following') }}</span>
        </div>
      </div>
    </div>
    <div class="w-full">
      <PostCreate v-if="!windowStore.isMobile" />
      <!-- 虚拟列表：只渲染可视区域，用上下 padding 占位总高度 -->
      <div ref="listRef" class="virtual-list w-full">
        <div :style="{ paddingTop: `${topPadding}px`, paddingBottom: `${bottomPadding}px` }">
          <div
            v-for="entry in visibleItems"
            :key="entry.key"
            :ref="(el) => registerRow(el, entry.key, postFeedStore.activeFeedType)"
            class="w-full"
          >
            <Posts
              :post="entry.item.data"
              :type="'post'"
              :isRetweet="entry.item.type === 'retweet'"
              :retweetedBy="entry.item.retweetedBy"
            />
          </div>
        </div>
        <div ref="observerEl" class="my-20 flex w-full items-center justify-center">
          <LoaderIcon v-if="postFeedStore.isLoading" :class="{ 'animate-spin': postFeedStore.isLoading }" :size="26" />
          <div v-else-if="!canLoadMore && postFeedStore.posts.length >= 0" class="text-sm text-gray-500">
            {{ t('home.noMoreContent') }}
          </div>
        </div>
      </div>
    </div>
  </MainContainer>

  <StickyAside>
    <!-- 搜索框 -->
    <SearchInput />
    <!-- 推送 -->
    <div class="flex w-full flex-col gap-4 pt-4">
      <AsideContent>
        <div class="p-4">
          <div class="font-bold">{{ t('premium.title') }}</div>
          <div class="mt-2">{{ t('premium.description') }}</div>
          <button class="mt-2 h-[2.5rem] w-fit min-w-[5rem] rounded-4xl bg-blue-400 px-2 font-bold">
            {{ t('premium.button') }}
          </button>
        </div>
      </AsideContent>
      <AsideContent>
        <div class="p-4">
          <div class="mb-4 font-bold">{{ t('explore.news.title') }}</div>
          <ul class="flex flex-col gap-4">
            <RankItem />
            <RankItem />
            <RankItem />
            <RankItem />
            <RankItem />
          </ul>
        </div>
      </AsideContent>
    </div>
  </StickyAside>
</template>

<script setup lang="ts">
import { LoaderIcon } from 'lucide-vue-next'
import {
  ref,
  computed,
  onActivated,
  onMounted,
  onBeforeUnmount,
  watch,
  watchEffect,
  nextTick,
  type ComponentPublicInstance,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter, useRoute } from 'vue-router'

import AsideContent from '@/components/layout/AsideContent.vue'
import RankItem from '@/components/layout/RankItem.vue'
import MainContainer from '@/components/layout/ScrollContainer.vue'
import StickyAside from '@/components/layout/StickyAside.vue'
import PostCreate from '@/components/post/PostCreate.vue'
import Posts from '@/components/post/PostItem.vue'
import SearchInput from '@/components/ui/SearchInput.vue'
import { useInfiniteScroll } from '@/composables/useInfiniteScroll'
import { useMessage } from '@/composables/useMessage'
import { usePostFeedStore, useUserStore, useWindowStore } from '@/stores'

const router = useRouter()
const route = useRoute()
const postFeedStore = usePostFeedStore()
const userStore = useUserStore()
const windowStore = useWindowStore()
const message = useMessage()
const { t } = useI18n()

type FeedType = 'forYou' | 'following'

// 虚拟列表的默认高度与超出渲染条数
const defaultItemHeight = 240
const overscanCount = 6
const estimateSampleLimit = 20

// 列表容器，用于计算相对滚动位置
const listRef = ref<HTMLElement | null>(null)
const loadMorePosts = async () => {
  try {
    await postFeedStore.loadMorePosts()
  } catch (error: any) {
    console.log(error.message || error)
  }
}

const refreshPosts = async () => {
  try {
    await postFeedStore.refreshPosts()
    resetHeightCache(postFeedStore.activeFeedType)
    await nextTick()
    updateListTop()
  } catch (error: any) {
    console.log(error.message || error)
  }
}

const switchFeed = async (type: 'forYou' | 'following') => {
  if (postFeedStore.isRefreshing) return
  try {
    await postFeedStore.switchFeedType(type)
  } catch (error: any) {
    console.log(error.message || error)
    message.error(error.message || '加载更多帖子失败，请稍后再试')
  }
  nextTick(() => {
    window.scrollTo({ top: windowStore.homeScrollTop[postFeedStore.activeFeedType] || 0, behavior: 'auto' })
  })
}

const scrollContainer = ref(null)

// 使用无限滚动组合式函数
const { targetEl: observerEl, canLoadMore } = useInfiniteScroll({
  loadMore: loadMorePosts,
  isLoading: computed(() => postFeedStore.isLoading),
  hasMore: computed(() => postFeedStore.hasMore),
  scrollContainerRef: scrollContainer,
  rootMargin: '0px 0px 500px 0px',
  debounceMs: 300,
})

const scrollToTop = () => {
  window.scrollTo({
    top: 0,
    behavior: 'smooth',
  })
}

// 按 feed 维护每条帖子测量高度
const heightCaches: Record<FeedType, Map<string, number>> = {
  forYou: new Map(),
  following: new Map(),
}

// 统计平均高度，给未测量项做预估
const heightStats: Record<FeedType, { total: number; count: number }> = {
  forYou: { total: 0, count: 0 },
  following: { total: 0, count: 0 },
}

// 预估高度会随测量动态调整
const estimatedHeightByFeed = {
  forYou: ref(defaultItemHeight),
  following: ref(defaultItemHeight),
}

const heightVersion = ref(0)

// 写入高度缓存并更新平均值
const updateRowHeight = (feedType: FeedType, key: string, nextHeight: number) => {
  if (!nextHeight || Number.isNaN(nextHeight)) return
  const cache = heightCaches[feedType]
  const previous = cache.get(key)
  const estimated = estimatedHeightByFeed[feedType].value
  const previousHeight = previous ?? estimated
  if (previous === nextHeight) return

  const offsetsSnapshot = feedType === postFeedStore.activeFeedType ? offsets.value : null
  const index = feedType === postFeedStore.activeFeedType ? keyIndexMap.value.get(key) : null
  const itemOffset = offsetsSnapshot && index != null ? offsetsSnapshot[index] : null
  const scrollTop = feedType === postFeedStore.activeFeedType ? scrollTopWithinList.value : 0

  cache.set(key, nextHeight)
  const stats = heightStats[feedType]
  if (previous == null) {
    stats.count += 1
    stats.total += nextHeight
  } else {
    stats.total += nextHeight - previous
  }

  if (stats.count > 0 && stats.count <= estimateSampleLimit) {
    estimatedHeightByFeed[feedType].value = Math.max(120, Math.round(stats.total / stats.count))
  }
  heightVersion.value += 1

  const delta = nextHeight - previousHeight
  if (delta !== 0 && itemOffset != null && itemOffset < scrollTop) {
    window.scrollBy({ top: delta, behavior: 'auto' })
  }
}

const rowObservers = new Map<string, ResizeObserver>()

// 绑定 DOM 测量，ResizeObserver 负责追踪高度变化
const registerRow = (el: Element | ComponentPublicInstance | null, key: string, feedType: FeedType) => {
  if (!el) {
    const observer = rowObservers.get(key)
    if (observer) {
      observer.disconnect()
      rowObservers.delete(key)
    }
    return
  }

  const resolvedElement = el instanceof Element ? el : (el as ComponentPublicInstance).$el
  if (!(resolvedElement instanceof Element)) return
  const element = resolvedElement as HTMLElement
  const height = Math.ceil(element.getBoundingClientRect().height)
  updateRowHeight(feedType, key, height)

  if (typeof ResizeObserver === 'undefined') return
  let observer = rowObservers.get(key)
  if (!observer) {
    observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === element) {
          const nextHeight = Math.ceil(entry.contentRect.height)
          updateRowHeight(feedType, key, nextHeight)
        }
      }
    })
    rowObservers.set(key, observer)
  } else {
    observer.disconnect()
  }
  observer.observe(element)
}

const resetHeightCache = (feedType: FeedType) => {
  heightCaches[feedType].clear()
  heightStats[feedType].count = 0
  heightStats[feedType].total = 0
  estimatedHeightByFeed[feedType].value = defaultItemHeight
  heightVersion.value += 1
}

const getItemKey = (item: any) => `${item.type}-${item.data._id}-${item.timestamp}`

const postItemsWithKey = computed(() =>
  postFeedStore.posts.map((item) => ({
    item,
    key: getItemKey(item),
  }))
)

const itemKeys = computed(() => postItemsWithKey.value.map((entry) => entry.key))

const keyIndexMap = computed(() => {
  const map = new Map<string, number>()
  itemKeys.value.forEach((key, index) => {
    map.set(key, index)
  })
  return map
})

const activeEstimatedHeight = computed(() => estimatedHeightByFeed[postFeedStore.activeFeedType].value)

// 前缀和数组：每一项的起始偏移
const offsets = computed(() => {
  heightVersion.value
  const keys = itemKeys.value
  const cache = heightCaches[postFeedStore.activeFeedType]
  const estimated = activeEstimatedHeight.value
  const result = new Array(keys.length + 1)
  result[0] = 0
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]
    const height = cache.get(key) ?? estimated
    result[index + 1] = result[index] + height
  }
  return result
})

const totalHeight = computed(() => {
  const list = offsets.value
  return list.length ? list[list.length - 1] : 0
})

const listTop = ref(0)
const viewportHeight = ref(typeof window === 'undefined' ? 0 : window.innerHeight)

// 列表在文档中的起点，用于换算窗口滚动
const updateListTop = () => {
  if (!listRef.value) return
  const rect = listRef.value.getBoundingClientRect()
  listTop.value = rect.top + window.scrollY
}

const updateViewportHeight = () => {
  viewportHeight.value = window.innerHeight
}

const handleResize = () => {
  updateViewportHeight()
  updateListTop()
}

// 当前滚动位置相对列表顶端的偏移
const scrollTopWithinList = computed(() => Math.max(0, windowStore.scrollY - listTop.value))

// 二分定位滚动位置对应的条目索引
const findStartIndex = (offsetsList: number[], scrollTop: number) => {
  let low = 0
  let high = offsetsList.length - 1
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (offsetsList[mid] <= scrollTop) {
      low = mid + 1
    } else {
      high = mid
    }
  }
  return Math.max(0, low - 1)
}

// 计算可视范围并加入 overscan
const visibleRange = computed(() => {
  const totalItems = itemKeys.value.length
  if (totalItems === 0) {
    return { start: 0, end: -1 }
  }
  const offsetsList = offsets.value
  const scrollTop = scrollTopWithinList.value
  const viewHeight = viewportHeight.value || window.innerHeight
  const startIndex = findStartIndex(offsetsList, scrollTop)
  const endIndex = findStartIndex(offsetsList, scrollTop + viewHeight)
  const start = Math.max(0, startIndex - overscanCount)
  const end = Math.min(totalItems - 1, endIndex + overscanCount)
  return { start, end }
})

const visibleItems = computed(() => {
  const range = visibleRange.value
  if (range.end < range.start) return []
  return postItemsWithKey.value.slice(range.start, range.end + 1)
})

// 上下 padding 维持总高度
const topPadding = computed(() => {
  const range = visibleRange.value
  if (range.end < range.start) return 0
  return offsets.value[range.start] ?? 0
})

const bottomPadding = computed(() => {
  const range = visibleRange.value
  if (range.end < range.start) return 0
  const endOffset = offsets.value[range.end + 1] ?? 0
  return Math.max(0, totalHeight.value - endOffset)
})

// DOM 元素的引用
const headerRef = ref<HTMLElement | null>(null)
const tabsRef = ref<HTMLElement | null>(null)

// 尺寸变量
let headerHeight = 0
let tabsHeight = 0

// 分别记录 Header 和 Tabs 当前被隐藏的距离
let hiddenHeaderHeight = 0
let hiddenTabsHeight = 0

watchEffect(() => {
  if (!windowStore.isMobile || !headerRef.value || !tabsRef.value) {
    return
  }
  const delta = windowStore.scrollDelta
  const scrollY = windowStore.scrollY

  if (scrollY <= 0) {
    hiddenHeaderHeight = 0
    hiddenTabsHeight = 0
  } else {
    const potentialTabsHeight = hiddenTabsHeight + delta
    const clampedTabsHeight = Math.max(0, Math.min(tabsHeight, potentialTabsHeight))
    const consumedDelta = clampedTabsHeight - hiddenTabsHeight

    hiddenTabsHeight = clampedTabsHeight

    const potentialHeaderHeight = hiddenHeaderHeight + delta - consumedDelta
    hiddenHeaderHeight = Math.max(0, Math.min(headerHeight, potentialHeaderHeight))
  }

  if (headerRef.value && tabsRef.value) {
    headerRef.value.style.transform = `translateY(-${hiddenHeaderHeight}px)`

    const tabsTranslateY = -hiddenHeaderHeight - hiddenTabsHeight
    tabsRef.value.style.transform = `translateY(${tabsTranslateY}px)`
  }
})

onActivated(async () => {
  // 设置元素高度和滚动监听器
  if (headerRef.value && tabsRef.value) {
    headerHeight = headerRef.value.offsetHeight
    tabsHeight = tabsRef.value.offsetHeight
  }
  // 首次加载当前tab帖子
  if (postFeedStore.posts.length === 0) {
    await postFeedStore.loadInitialPosts()
  }
  await nextTick()
  updateViewportHeight()
  updateListTop()
})

onMounted(() => {
  updateViewportHeight()
  updateListTop()
  window.addEventListener('resize', handleResize, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  observerEl.value = null
  rowObservers.forEach((observer) => observer.disconnect())
  rowObservers.clear()
})

// 切换流或列表长度变化时，更新列表起点
watch(
  () => postFeedStore.activeFeedType,
  () => {
    heightVersion.value += 1
    nextTick(() => {
      updateListTop()
    })
  }
)

watch(
  () => postFeedStore.posts.length,
  () => {
    nextTick(() => {
      updateListTop()
    })
  }
)

watch(
  () => windowStore.isMobile,
  () => {
    nextTick(() => {
      updateListTop()
    })
  }
)

const handleMobileMenuOpen = async () => {
  router.push({ path: route.path, query: { ...route.query, modal: 'mobileMenu' } })
}
</script>
<style scoped>
.active-tab {
  font-weight: 600;
  color: black;
}
.dark .active-tab {
  color: white;
}
.tab-text-wrapper {
  position: relative;
}
.tab-text-wrapper::after {
  content: '';
  position: absolute;
  bottom: -0.4rem;
  left: 0;
  width: 100%;
  height: 0.2rem;
  background-color: #1d4ed8;
  border-radius: 9999px;
  transform: scaleX(0);
  transition: transform 0.3s ease;
}
.active-tab .tab-text-wrapper::after {
  transform: scaleX(1);
}
.virtual-list {
  overflow-anchor: none;
}
</style>
