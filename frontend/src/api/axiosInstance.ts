import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios'

import { useUserStore } from '@/stores'

type SessionRequest = InternalAxiosRequestConfig & { _account?: string; _retry?: boolean }

const axiosInstance: AxiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  timeout: 60000, // 60秒
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
})

// 请求拦截器 (Request Interceptor)
axiosInstance.interceptors.request.use(
  (config: SessionRequest) => {
    const userStore = useUserStore()
    if (config._retry && config._account !== userStore.user?._id) throw new Error('当前账号已更改')
    // 将 AccessToken 放到请求头
    if (userStore.isAuthenticated) {
      config._account = userStore.user?._id
      config.headers.Authorization = `Bearer ${userStore.accessToken}`
    }
    return config
  },
  (error) => {
    console.error('Request Error:', error)
    return Promise.reject(error)
  }
)

// 响应拦截器 (Response Interceptor)
axiosInstance.interceptors.response.use(
  (response) => {
    return response.data
  },
  async (error) => {
    // 原始请求配置
    const originalRequest: SessionRequest | undefined = error.config

    let userFriendlyMessage = '操作失败，请稍后重试'
    // 服务区响应状态码不在 2xx 范围内
    if (error.response) {
      const { status, data } = error.response

      switch (status) {
        case 401:
          if (
            data?.code === 'TOKEN_EXPIRED' &&
            originalRequest?._account &&
            !originalRequest._retry &&
            !['/auth/refresh-token', '/auth/logout'].includes(originalRequest.url || '')
          ) {
            const userStore = useUserStore()
            if (originalRequest._account !== userStore.user?._id) break
            originalRequest._retry = true
            // 其他请求可能已经完成刷新。迟到的 401 沿用新令牌，不能在切号后重放。
            const sameToken = originalRequest.headers.Authorization === `Bearer ${userStore.accessToken}`
            if ((await userStore.ensureValidToken(sameToken)) && originalRequest._account === userStore.user?._id)
              return axiosInstance(originalRequest)
          }
          userFriendlyMessage = data?.message || '认证失败，请重新登录'
          break
        case 403:
          // 服务器拒绝执行，可能是权限不足
          userFriendlyMessage = '您没有权限执行此操作'
          console.error('403: 权限不足')
          break
        case 404:
          // 请求的资源未找到
          userFriendlyMessage = data.message || '请求的资源未找到'
          console.error('404: Not Found...')
          break
        case 409:
          // 上传资源冲突
          userFriendlyMessage = data.message || '资源提交冲突'
          console.error(`409: 资源冲突：${data.message}`)
          break
        case 500:
          // 服务器内部错误
          userFriendlyMessage = data.message || '服务器内部错误，请联系管理员'
          console.error('500: 服务器内部错误')
          break
        default:
          userFriendlyMessage = data.message || `发生未知错误 (code: ${status})`
          console.error(`Error: ${status}${data.message}`)
      }
    } else if (error.request) {
      // 请求已发出但是没有响应
      userFriendlyMessage = '网络连接异常，请检查您的网络设置'
      console.error('网络错误:', error.request)
    } else {
      // 设置请求时触发了一个错误
      userFriendlyMessage = '请求发送失败，请检查代码'
      console.error('请求设置错误:', error.message)
    }

    // 创建新的对象，带有可读的message
    const customError = {
      message: userFriendlyMessage,
      originalError: error,
    }
    // 抛出格式化后的错误信息
    return Promise.reject(customError)
  }
)

export default axiosInstance
