import { jwtDecode } from 'jwt-decode'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import {
  registerUser,
  loginUser,
  logoutUser,
  fetchCurrentUser,
  fetchUserByUsername,
  updateUserProfileAPI,
  refreshAccessToken,
  followUserAPI,
  unfollowUserAPI,
} from '@/api/index.ts'
import { useUserPostStore } from '@/stores'
import { type UserProfile, type AuthPayload } from '@/types'

const useUserStore = defineStore(
  'user',
  () => {
    const userPostStore = useUserPostStore()

    // state
    const user = ref<UserProfile | null>(null)
    const accessToken = ref<string | null>(null)

    // 用户当前状态
    const isLogining = ref<boolean>(false)
    const isRegistering = ref<boolean>(false)
    // 判断用户是否登录
    const isAuthenticated = computed(() => !!user.value && !!accessToken.value)

    // HTTP、页面恢复和 Socket 认证共用同一次刷新。
    let refreshing: Promise<boolean> | null = null
    let refreshingToken: string | null = null
    async function ensureValidToken(force = false): Promise<boolean> {
      if (!isAuthenticated.value) return false
      const token = accessToken.value
      if (refreshing && refreshingToken === token) return refreshing
      if (!force) {
        try {
          const { exp } = jwtDecode(accessToken.value!)
          if (exp && exp > Math.floor(Date.now() / 1000) + 300) return true
        } catch {
          // 无法解析时尝试用现有会话刷新。
        }
      }
      const identity = user.value?._id
      const unchanged = () => user.value?._id === identity && accessToken.value === token
      refreshingToken = token
      refreshing = refreshAccessToken()
        .then((result) => {
          if (!unchanged()) return false
          if (!result.accessToken || result.user?._id !== identity) {
            user.value = null
            accessToken.value = null
            return false
          }
          user.value = result.user
          accessToken.value = result.accessToken
          return true
        })
        .catch((error) => {
          // 临时断网不等于登录失效。只在服务端明确拒绝时清理本地身份。
          const status = error?.originalError?.response?.status
          if ((status === 401 || status === 403) && unchanged()) {
            user.value = null
            accessToken.value = null
          }
          return false
        })
        .finally(() => {
          if (refreshingToken === token) {
            refreshingToken = null
            refreshing = null
          }
        })
      return refreshing
    }

    // 检查/更新用户登录信息
    async function checkCurrentUser() {
      const identity = user.value?._id
      try {
        const res = await fetchCurrentUser()
        if (!res) {
          throw new Error('从服务器返回的数据格式不正确')
        }
        if (user.value?._id === identity) user.value = res.userProfile
      } catch (err: any) {
        const response = err?.originalError?.response
        // 过期令牌的刷新失败可能仅因网络中断，刷新接口已负责处理明确失效的会话。
        if (response?.status === 401 && response.data?.code !== 'TOKEN_EXPIRED' && user.value?._id === identity) {
          user.value = null
          accessToken.value = null
        }
        console.error('获取当前用户信息失败:', err.message)
      }
    }

    // 登录方法
    async function login(params: AuthPayload) {
      if (isLogining.value) return
      try {
        isLogining.value = true
        const res = await loginUser(params)
        const userData = res.user
        if (!res.user) {
          throw new Error('从服务器返回的数据格式不正确')
        }
        user.value = userData
        accessToken.value = res.accessToken
      } catch (err) {
        throw err
      } finally {
        isLogining.value = false
      }
    }
    // 注册方法
    async function register(params: AuthPayload) {
      if (isRegistering.value) return
      try {
        isRegistering.value = true
        const res = await registerUser(params)
        const userData = res.user
        if (!res.user) {
          throw new Error('从服务器返回的数据格式不正确')
        }
        user.value = userData
        accessToken.value = res.accessToken
      } catch (err) {
        throw err
      } finally {
        isRegistering.value = false
      }
    }
    // 登出方法
    async function logout() {
      try {
        user.value = null
        await logoutUser()
      } catch (err) {
        throw err
      } finally {
        user.value = null
        accessToken.value = null
        location.reload()
      }
    }

    // profile页面用户信息的状态
    const currentUserProfile = ref<UserProfile | null>(null)
    const isFollowing = ref<boolean>(false)
    const isSelf = computed(() => {
      return currentUserProfile.value?.username === user.value?.username
    })
    const isLoading = ref(false)
    let profileRequest = 0

    // 获取用户信息
    async function fetchUserProfile(username: string) {
      const request = ++profileRequest
      if (currentUserProfile.value?.username !== username) {
        currentUserProfile.value = null
        isFollowing.value = false
      }
      isLoading.value = true
      try {
        // 清空上一次用户帖子相关数据
        userPostStore.resetAll()
        const res = await fetchUserByUsername(username)
        // 快速切换主页时，只允许最后一次查询决定私信按钮的收件人。
        if (request !== profileRequest) return
        currentUserProfile.value = res.userProfile
        isFollowing.value = !!res.userProfile.isFollowing
      } catch {
        if (request === profileRequest) console.error('获取用户信息失败')
      } finally {
        if (request === profileRequest) isLoading.value = false
      }
    }

    // 用户更新信息
    async function updateUserProfile(profileData: Partial<UserProfile>) {
      try {
        const res = await updateUserProfileAPI(profileData)
        if (!res) {
          throw new Error('从服务器返回的数据格式不正确')
        }
        user.value = res.userProfile
        if (currentUserProfile.value?._id === res.userProfile._id) {
          currentUserProfile.value = res.userProfile
        }
      } catch (err) {
        throw err
      }
    }

    // 关注关注用户
    async function follow(username: string) {
      if (isAuthenticated.value === false) {
        throw new Error('请先登录')
      }
      if (isSelf.value) return
      if (!currentUserProfile.value) return
      try {
        const res = await followUserAPI(username)
        if (!res) {
          throw new Error('从服务器返回的数据格式不正确')
        }
        isFollowing.value = res.isFollowing
        if (currentUserProfile.value?.username === username) {
          currentUserProfile.value.stats.followersCount!++
        }
      } catch (err) {
        throw err
      }
    }

    // 取消关注用户
    async function unfollow(username: string) {
      if (isAuthenticated.value === false) {
        throw new Error('请先登录')
      }
      if (isSelf.value) return
      if (!currentUserProfile.value) return
      try {
        const res = await unfollowUserAPI(username)
        if (!res) {
          throw new Error('从服务器返回的数据格式不正确')
        }
        isFollowing.value = res.isFollowing
        if (currentUserProfile.value?.username === username) {
          currentUserProfile.value.stats.followersCount!--
        }
      } catch (err) {
        throw err
      }
    }

    // Token 管理方法
    function setAccessToken(token: string | null) {
      accessToken.value = token
    }

    function getAccessToken() {
      return accessToken.value
    }

    function removeAccessToken() {
      accessToken.value = null
    }

    // 用户信息管理方法
    function setUser(userData: UserProfile | null) {
      user.value = userData
    }

    return {
      // 状态
      user,
      accessToken,
      isAuthenticated,
      isLogining,
      isRegistering,
      // Token 管理
      setAccessToken,
      getAccessToken,
      removeAccessToken,

      // 用户信息管理
      setUser,

      // 用户操作
      checkCurrentUser,
      fetchUserProfile,
      updateUserProfile,
      currentUserProfile,
      ensureValidToken,
      follow,
      unfollow,
      isFollowing,
      isSelf,
      isLoading,
      login,
      register,
      logout,
    }
  },
  {
    persist: [
      {
        pick: ['user', 'accessToken'],
        storage: localStorage,
      },
    ],
  }
)

export default useUserStore
