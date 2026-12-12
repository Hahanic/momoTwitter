import assert from 'node:assert/strict'
import { once } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { after, before, beforeEach, test } from 'node:test'

import axios from 'axios'
import express from 'express'

import AiConversation from '../src/db/model/AiConversation.js'
import Post from '../src/db/model/Post.js'
import { errorHandler } from '../src/middleware/errorHandler.js'
import botRoutes from '../src/routes/botRoutes.js'
import postRoutes from '../src/routes/postRoutes.js'
import { chatWithAI, translateText } from '../src/services/aiService.js'
import { generateAccessToken } from '../src/utils/index.js'

let server
let baseURL
let token

before(async () => {
  process.env.JWT_SECRET = 'test-only'
  token = generateAccessToken('0123456789abcdef01234567')
  const app = express()
  app.use(express.json())
  app.use('/api/bot', botRoutes)
  app.use('/api/posts', postRoutes)
  app.use(errorHandler)
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  baseURL = `http://127.0.0.1:${server.address().port}/api`
})

beforeEach(() => {
  process.env.DEEPSEEK_API_KEY = 'test-key'
  delete process.env.DEEPSEEK_MODEL
})

after(() => {
  server.close()
  server.closeAllConnections()
})

const post = (path, body) =>
  fetch(baseURL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })

test('帖子翻译直连 DeepSeek 并保留原接口的返回格式', async (t) => {
  const content = 'Hello @momo #test 🙂 https://example.com'
  const translatedContent = '你好 @momo #test 🙂 https://example.com'
  t.mock.method(Post, 'findById', async () => ({ content }))
  const request = t.mock.method(axios, 'post', async () => ({
    data: { choices: [{ message: { content: `  ${translatedContent}\n` } }] },
  }))

  const response = await post('/posts/123/translate', { targetLanguage: 'zh-CN' })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { message: '翻译成功', translatedContent, language: 'zh-CN' })
  const [url, body, config] = request.mock.calls[0].arguments
  assert.equal(url, 'https://api.deepseek.com/chat/completions')
  assert.equal(config.headers.Authorization, 'Bearer test-key')
  assert.equal(config.responseType, 'json')
  assert.equal(body.model, 'deepseek-flash')
  assert.deepEqual(body.thinking, { type: 'disabled' })
  assert.equal(body.stream, false)
  assert.equal(body.messages[0].role, 'system')
  assert.match(body.messages[0].content, /zh-CN/)
  assert.deepEqual(body.messages[1], { role: 'user', content })
})

test('聊天只发送角色和正文，兼容跨字节分块、心跳和空的首帧', async (t) => {
  process.env.DEEPSEEK_MODEL = 'deepseek-v4-pro'
  const events = [
    ': keep-alive',
    'data: {"choices":[{"delta":{"role":"assistant","content":""}}]}',
    'data: {"choices":[{"delta":{"content":"你好"}}]}',
    'data: {"choices":[{"delta":{"content":"🙂"}}]}',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
    'data: [DONE]',
  ]
  const bytes = Buffer.from(events.join('\r\n\r\n') + '\r\n\r\n')
  const request = t.mock.method(axios, 'post', async () => ({
    data: Readable.from(Array.from(bytes, (byte) => Buffer.from([byte]))),
  }))
  const save = t.mock.method(AiConversation.prototype, 'save', async () => {})
  const response = await post('/bot/chat', { message: 'Hello' })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /text\/event-stream/)
  const [first, second, end] = (await response.text()).trim().split('\n\n')
  const conversation = save.mock.calls[0].this
  assert.deepEqual(JSON.parse(first.slice(6)), {
    choices: [{ delta: { role: 'assistant', content: '你好' } }],
    conversationId: conversation.id,
  })
  assert.deepEqual(JSON.parse(second.slice(6)), { choices: [{ delta: { content: '🙂' } }] })
  assert.equal(end, 'data: [DONE]')
  assert.equal(conversation.messages.at(-1).content, '你好🙂')
  const [url, body, config] = request.mock.calls[0].arguments
  assert.equal(url, 'https://api.deepseek.com/chat/completions')
  assert.equal(config.headers.Authorization, 'Bearer test-key')
  assert.equal(config.responseType, 'stream')
  assert.equal(body.model, 'deepseek-v4-pro')
  assert.equal(body.stream, true)
  assert.deepEqual(body.messages, [
    { role: 'system', content: conversation.messages[0].content },
    { role: 'user', content: 'Hello' },
  ])
})

test('未配置密钥时不发出任何上游请求', async (t) => {
  process.env.DEEPSEEK_API_KEY = '  '
  const request = t.mock.method(axios, 'post', async () => {})
  await assert.rejects(translateText('Hi', 'zh-CN'), /DEEPSEEK_API_KEY/)
  await assert.rejects(chatWithAI([]), /DEEPSEEK_API_KEY/)
  assert.equal(request.mock.callCount(), 0)
})

test('空翻译或被截断的翻译视为失败', async (t) => {
  const choice = { message: { content: ' ' } }
  t.mock.method(axios, 'post', async () => ({ data: { choices: [choice] } }))
  await assert.rejects(translateText('Hi', 'zh-CN'), /翻译服务暂时不可用/)
  choice.message.content = '你'
  choice.finish_reason = 'length'
  await assert.rejects(translateText('Hi', 'zh-CN'), /翻译服务暂时不可用/)
})

test('上游拒绝聊天时返回 JSON 错误，日志和响应不包含密钥', async (t) => {
  const log = t.mock.method(console, 'error', () => {})
  t.mock.method(axios, 'post', async () => {
    throw Object.assign(new Error('Bearer test-key'), { response: { status: 401 } })
  })
  const response = await post('/bot/chat', { message: 'Hello' })
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { message: 'AI聊天服务暂时不可用' })
  assert.deepEqual(log.mock.calls[0].arguments, ['DeepSeek 请求失败', 401])
})

test('上游只返回错误事件时不保存空对话', async (t) => {
  t.mock.method(axios, 'post', async () => ({
    data: Readable.from(['data: {"error":{"message":"internal details"}}\n\ndata: [DONE]\n\n']),
  }))
  const save = t.mock.method(AiConversation.prototype, 'save', async () => {})
  const response = await post('/bot/chat', { message: 'Hello' })
  assert.equal(response.status, 502)
  assert.deepEqual(await response.json(), { message: 'AI聊天服务暂时不可用' })
  assert.equal(save.mock.callCount(), 0)
})

test('DeepSeek 在正文中途断流时不把部分回复写入历史', { timeout: 5000 }, async (t) => {
  const stream = new PassThrough()
  t.mock.method(axios, 'post', async () => ({ data: stream }))
  const save = t.mock.method(AiConversation.prototype, 'save', async () => {})
  stream.write('data: {"choices":[{"delta":{"content":"未完成"}}]}\n\n')
  const response = await post('/bot/chat', { message: 'Hello' })
  assert.equal(response.status, 200)
  stream.end()
  await assert.rejects(response.text())
  assert.equal(save.mock.callCount(), 0)
})

test('客户端取消聊天会中止上游请求且不保存对话', { timeout: 5000 }, async (t) => {
  const stream = new PassThrough()
  const closed = new Promise((resolve) => stream.once('close', resolve))
  t.mock.method(axios, 'post', async (url, body, { signal }) => {
    signal.addEventListener('abort', () => stream.destroy(new Error('客户端取消')), { once: true })
    return { data: stream }
  })
  const save = t.mock.method(AiConversation.prototype, 'save', async () => {})
  stream.write('data: {"choices":[{"delta":{"content":"第一段"}}]}\n\n')
  const response = await post('/bot/chat', { message: 'Hello' })
  await response.body.cancel()
  await closed
  assert.equal(save.mock.callCount(), 0)
})
