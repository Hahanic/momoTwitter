import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

import { nextEvent, until } from './chatServer.js'

// 直接加载项目的 Vue 状态、Axios 拦截器和 Socket 客户端，避免复制客户端实现。
export async function startClient(t, { origin, folder }, account) {
  const root = fileURLToPath(new URL('../../frontend/', import.meta.url))
  const memory = new Map()
  const storage = {
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => memory.set(k, v),
    removeItem: (k) => memory.delete(k),
  }
  for (const key of ['localStorage', 'sessionStorage']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value: storage })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  const vite = await createServer({
    root,
    configFile: false,
    envDir: false,
    cacheDir: resolve(folder, 'vite-cache'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    define: {
      'import.meta.env.VITE_BASE_URL': JSON.stringify(origin),
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(origin + '/api'),
    },
    resolve: { alias: { '@': resolve(root, 'src') } },
  })
  const pinia = createPinia()
  const transport = await vite.ssrLoadModule('/src/socket/index.ts')
  t.after(async () => {
    transport.closeSocket()
    disposePinia(pinia)
    await vite.close()
  })
  const { useChatStore, useUserStore } = await vite.ssrLoadModule('/src/stores/index.ts')
  setActivePinia(pinia)
  const user = useUserStore(pinia)
  user.setUser({ _id: account.id, username: account.name })
  user.setAccessToken(account.token)
  const chat = useChatStore(pinia)
  const socket = transport.initSocket(account.token)
  await nextEvent(socket, 'connected')
  await until(() => chat.listLoaded, '客户端收件箱')
  return { chat, socket, user, memory }
}
