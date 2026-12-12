import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

import express from 'express'
import mongoose from 'mongoose'
import { Server } from 'socket.io'
import { io as clientIO } from 'socket.io-client'

import { refreshAccessToken } from '../../backend/src/controller/auth.js'
import Conversation from '../../backend/src/db/model/Conversation.js'
import Message from '../../backend/src/db/model/Message.js'
import Session from '../../backend/src/db/model/Session.js'
import User from '../../backend/src/db/model/User.js'
import { errorHandler } from '../../backend/src/middleware/errorHandler.js'
import chatRoutes from '../../backend/src/routes/chatRoutes.js'
import userRoutes from '../../backend/src/routes/userRoutes.js'
import { initSocket, userSockets } from '../../backend/src/socket/index.js'
import { generateAccessToken, generateRefreshToken } from '../../backend/src/utils/index.js'

export async function until(predicate, label) {
  const end = Date.now() + 5000
  while (Date.now() < end) {
    if (await predicate()) return
    await pause(10)
  }
  throw Error('等待超时 ' + label)
}

export const nextEvent = (socket, event) => once(socket, event, { signal: AbortSignal.timeout(5000) })
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

// 只允许连接刚启动的临时进程，完全不读取开发数据库配置。
export async function startFixture(t) {
  const folder = await mkdtemp(resolve(tmpdir(), 'momo-chat-test-'))
  process.env.JWT_SECRET = randomUUID()
  const reservation = createServer()
  const dbPort = await listen(reservation)
  await new Promise((done) => reservation.close(done))
  const child = spawn(
    'mongod',
    [
      '--bind_ip',
      '127.0.0.1',
      '--port',
      String(dbPort),
      '--dbpath',
      folder,
      '--logpath',
      resolve(folder, 'mongo.log'),
      '--wiredTigerCacheSizeGB',
      '0.25',
      '--setParameter',
      'diagnosticDataCollectionEnabled=false',
    ],
    { windowsHide: true, stdio: 'ignore' }
  )
  const stopped = new Promise((done) => child.once('close', done))
  const app = express()
  const server = createServer(app)
  const io = new Server(server, { serveClient: false })
  const sockets = []
  t.after(async () => {
    for (const socket of sockets) socket.disconnect()
    await new Promise((done) => io.close(done))
    await mongoose.disconnect()
    if (child.pid && child.exitCode === null) child.kill()
    await stopped
    await rm(folder, { recursive: true, maxRetries: 5, retryDelay: 200 })
  })
  await once(child, 'spawn')
  const uri = 'mongodb://127.0.0.1:' + dbPort + '/chat_' + randomUUID().replaceAll('-', '')
  const check = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 9000 })
  try {
    await check.connect()
    const status = await check
      .db('admin')
      .command({ serverStatus: 1, metrics: 0, extra_info: 0, wiredTiger: 0 }, { enableUtf8Validation: false })
    if (Number(status.pid) !== child.pid || child.exitCode !== null) throw Error('临时 MongoDB 进程不匹配')
  } finally {
    await check.close()
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 })
  await Promise.all([Message.init(), Conversation.init(), User.init()])
  initSocket(io)
  const control = { historyRequests: 0, failHistory: false, refreshToken: null, refreshRequests: 0 }
  app.use(express.json())
  app.use(
    '/api/users',
    (req, _res, next) => {
      if (control.holdNextProfile) {
        control.holdNextProfile = false
        control.releaseProfile = next
      } else next()
    },
    userRoutes
  )
  app.use(
    '/api/chat',
    (req, res, next) => {
      req.io = io
      req.userSockets = userSockets
      if (control.holdNextDetail && req.method === 'GET' && /^\/[0-9a-f]{24}$/.test(req.path)) {
        const respond = res.json.bind(res)
        control.holdNextDetail = false
        res.json = (data) => {
          control.releaseDetail = () => respond(data)
        }
      }
      if (req.path.endsWith('/messages')) {
        control.historyRequests++
        if (control.holdNextHistory) {
          control.holdNextHistory = false
          control.releaseHistory = next
          return
        }
        if (control.failHistory) return res.status(503).json({ message: '模拟历史请求失败' })
      }
      next()
    },
    chatRoutes
  )
  app.post('/api/auth/refresh-token', (req, res) => {
    control.refreshRequests++
    if (control.failRefresh) return res.status(503).json({ message: '模拟会话服务暂时不可用' })
    req.cookies = { refreshToken: control.refreshToken }
    return refreshAccessToken(req, res)
  })
  app.use(errorHandler)
  const origin = 'http://127.0.0.1:' + (await listen(server))
  const createUser = async (name) => {
    const user = await User.create({
      username: name,
      displayName: name,
      email: name + '@example.test',
      password: randomUUID(),
    })
    const session = await Session.create({ userId: user.id, userAgent: 'test', ipAddress: '127.0.0.1' })
    return { id: user.id, name, token: generateAccessToken(user.id), refreshToken: generateRefreshToken(session.id) }
  }
  const request = async (u, path = '', body, method = body ? 'POST' : 'GET') => {
    const headers = { 'Content-Type': 'application/json' }
    if (u) headers.Authorization = 'Bearer ' + u.token
    const response = await fetch(origin + '/api/chat' + path, {
      headers,
      method,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
    return { ...(await response.json()), status: response.status }
  }
  const dm = (a, b) => request(a, '', { isGroup: false, recipientId: b.id })
  const history = (user, id, query = '') => request(user, '/' + id + '/messages' + query)
  const info = async (user, id) => (await request(user, '/' + id)).conversation
  const wire = (user) => {
    const client = clientIO(origin, {
      auth: { token: user.token },
      transports: ['websocket'],
      autoConnect: false,
      forceNew: true,
    })
    sockets.push(client)
    return client
  }
  const connect = async (user) => {
    const s = wire(user)
    const ready = nextEvent(s, 'connected')
    s.connect()
    await ready
    return s
  }
  return { origin, io, folder, control, createUser, request, dm, history, info, connect, wire }
}
