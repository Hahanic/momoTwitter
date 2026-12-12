import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'

import Conversation from '../backend/src/db/model/Conversation.js'
import Message from '../backend/src/db/model/Message.js'
import { userSockets } from '../backend/src/socket/index.js'

import { startClient } from './support/chatClient.js'
import { nextEvent, startFixture, until } from './support/chatServer.js'

const rpc = (client, name, data) => client.timeout(5000).emitWithAck(name, data)
const send = (client, conversationId, content, clientMessageId = randomUUID()) =>
  rpc(client, 'sendMessage', { conversationId, content, clientMessageId })
const read = (client, conversationId, messageId) => rpc(client, 'markRead', { conversationId, messageId })

test('用户聊天集成回归', async (t) => {
  const fixture = await startFixture(t)
  const { io, control, createUser, request, dm, history, info, connect, wire } = fixture
  const [a, b, c, d] = await Promise.all(['alice', 'ben', 'clara', 'dan'].map(createUser))
  const [A, B, C] = await Promise.all([a, b, c].map(connect))

  await t.test('登录校验、搜索可见字段和输入错误', async () => {
    assert.equal((await request(null)).status, 401)
    assert.equal((await request(a)).status, 200)
    assert.equal((await dm(a, a)).status, 400)
    assert.equal((await dm(a, { id: 'bad' })).status, 400)
    assert.equal((await dm(a, { id: String(new mongoose.Types.ObjectId()) })).status, 404)
    const matches = await request(a, '/recipients?q=%40Ben')
    assert.deepEqual(
      matches.users.map((v) => v.username),
      ['ben']
    )
    assert.deepEqual(Object.keys(matches.users[0]).sort(), ['_id', 'avatarUrl', 'displayName', 'username'])
    assert.equal((await request(a, '/recipients?q=alice')).users.length, 0)
    assert.equal((await request(a, '/recipients?q=.')).users.length, 0)
    assert.equal((await request(a, '?cursor=invalid')).status, 400)
  })

  const first = await dm(a, b)
  const id = first.conversation._id
  await t.test('首条消息前不打扰接收者，未参与者不能访问或投递', async () => {
    assert.equal(first.status, 201)
    assert.equal(first.conversation.peerOnline, true)
    assert.equal(first.conversation.unreadCount, 0)
    assert.equal((await request(b)).conversations.length, 0)
    assert.equal((await history(b, id)).status, 403)
    assert.equal((await send(B, id, '尚未打开的会话')).code, 403)
    assert.equal((await history(c, id)).status, 403)
    assert.equal((await send(C, id, '第三人')).code, 403)
    assert.equal((await send(A, id, '   ')).code, 400)
    assert.equal((await send(A, id, 'a'.repeat(5001))).code, 400)
    assert.equal((await history(a, id)).messages.length, 0)
  })

  await t.test('发送确认与回显去重，同一文字的不同提交仍能独立保存', async () => {
    const fromA = nextEvent(A, 'newMessage')
    const toB = nextEvent(B, 'newMessage')
    const key = randomUUID()
    let received = 0
    const count = () => received++
    B.on('newMessage', count)
    const results = await Promise.all(Array.from({ length: 6 }, () => send(A, id, '第一条', key)))
    assert.ok(results.every((r) => r.ok))
    assert.ok(results.every((r) => r.previousMessageId === null))
    const messageId = results[0].message._id
    assert.deepEqual([...new Set(results.map((r) => r.message._id))], [messageId])
    assert.equal((await fromA)[0].message._id, messageId)
    assert.equal((await toB)[0].message._id, messageId)
    assert.equal((await info(b, id)).unreadCount, 1)
    assert.equal((await info(a, id)).unreadCount, 0)
    assert.equal((await send(A, id, '修改后', key)).code, 409)
    assert.equal(received, 1)
    B.off('newMessage', count)
    const second = await send(A, id, '第一条')
    assert.notEqual(second.message._id, messageId)
    assert.equal((await history(b, id)).messages.length, 2)
    assert.equal(io.sockets.adapter.rooms.get(id).size, 2)
  })

  await t.test('已读绑定实际收到的消息，设备间同步，重放不回退，回复不误读', async () => {
    const B2 = await connect(b)
    const [one, two] = (await history(b, id)).messages
    assert.equal((await read(C, id, one._id)).code, 403)
    assert.equal((await read(B, id)).code, 400)
    assert.equal((await read(A, id, one._id)).code, 400)
    const otherDevice = nextEvent(B2, 'conversationRead')
    const receipt = await read(B, id, one._id)
    assert.equal(receipt.conversation.unreadCount, 1)
    assert.equal((await otherDevice)[0].conversation.firstUnreadId, two._id)
    await send(B, id, '自己的回复')
    assert.equal((await info(b, id)).unreadCount, 1)
    assert.equal((await read(B2, id, two._id)).conversation.unreadCount, 0)
    assert.equal((await read(B, id, one._id)).conversation.lastReadMessageId, two._id)
    B2.disconnect()
    await until(() => userSockets.get(b.id)?.size === 1, '关闭第二台设备')
  })

  await t.test('个人设置跨设备可见，重开不返回其他成员的偏好', async () => {
    const prefs = { isSticky: true, isMuted: true, peerNickname: '仅本机用户可见' }
    const notice = nextEvent(B, 'conversationSettings')
    assert.equal((await request(b, '/' + id + '/settings', prefs, 'PATCH')).status, 200)
    assert.equal((await notice)[0].conversation.displayName, prefs.peerNickname)
    assert.equal((await request(c, '/' + id + '/settings', prefs, 'PATCH')).status, 403)
    const mine = (await dm(b, a)).conversation
    assert.equal(mine._id, id)
    assert.equal(mine.isSticky, true)
    assert.equal(mine.isMuted, true)
    assert.equal(mine.displayName, prefs.peerNickname)
    const theirs = (await dm(a, b)).conversation
    assert.ok(!('participants' in theirs))
    assert.equal(theirs.peerNickname, undefined)
    assert.equal(theirs.isMuted, false)
    assert.equal(theirs.isSticky, false)
    await send(A, id, '静音消息')
    assert.equal((await info(b, id)).unreadCount, 1)
    assert.deepEqual((await request(b, '/unread')).unread, [])
  })

  await t.test('并发双向私聊只有一条记录，旧会话补键且保留消息', async () => {
    const pair = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? dm(a, c) : dm(c, a))))
    assert.equal(new Set(pair.map((r) => r.conversation._id)).size, 1)
    assert.equal(pair.filter((r) => r.status === 201).length, 1)
    const legacy = await Conversation.create({ participants: [{ userId: d.id }, { userId: a.id }] })
    await Message.create({ conversationId: legacy._id, senderId: d.id, content: '旧消息' })
    const old = await dm(a, d)
    assert.equal(old.status, 200)
    assert.equal(old.conversation._id, legacy.id)
    assert.equal((await history(a, legacy.id)).messages[0].content, '旧消息')
    assert.ok((await Conversation.findById(legacy.id)).privateKey)
    const page1 = await request(b, '?limit=1')
    assert.equal(page1.conversations[0]._id, id)
    const firstPage = await request(a, '?limit=2')
    const secondPage = await request(a, '?limit=2&cursor=' + firstPage.nextCursor)
    assert.equal(new Set([...firstPage.conversations, ...secondPage.conversations].map((x) => x._id)).size, 3)
    assert.equal(secondPage.nextCursor, null)
  })

  await t.test('群聊拒绝缺少成员的请求，创建后现有连接都能收到首条', async () => {
    const create = (participantIds) => request(a, '', { isGroup: true, groupName: '读书会', participantIds })
    for (const list of [
      undefined,
      [],
      [a.id, b.id, b.id],
      [b.id, 'bad'],
      [b.id, String(new mongoose.Types.ObjectId())],
    ]) {
      assert.equal((await create(list)).status, 400)
    }
    const events = [A, B, C].map((s) => nextEvent(s, 'newConversation'))
    const group = await create([b.id, c.id])
    assert.equal(group.status, 201)
    assert.equal(group.conversation.memberCount, 3)
    const gid = group.conversation._id
    await Promise.all(events)
    assert.equal(io.sockets.adapter.rooms.get(gid).size, 3)
    const live = [A, B, C].map((s) => nextEvent(s, 'newMessage'))
    const ack = await send(A, gid, '大家好')
    assert.ok(ack.ok)
    for (const [event] of await Promise.all(live)) assert.equal(event.message._id, ack.message._id)
    assert.equal((await history(c, gid)).messages.length, 1)
    assert.equal((await history(d, gid)).status, 403)
    assert.equal((await read(B, id, ack.message._id)).code, 400)
  })

  await t.test('同毫秒跨页、前向补拉与已读边界一致', async () => {
    const {
      conversation: { _id: cid },
    } = await dm(d, c)
    await dm(c, d)
    const epoch = Date.now() - 5000
    const rows = Array.from({ length: 34 }, (_, i) => ({
      conversationId: new mongoose.Types.ObjectId(cid),
      senderId: new mongoose.Types.ObjectId(d.id),
      content: String(i + 1),
      createdAt: new Date(epoch + Math.max(0, i - 4)),
    }))
    await Message.collection.insertMany(rows)
    const latest = await history(c, cid)
    const older = await history(c, cid, '?cursor=' + latest.nextCursor)
    assert.deepEqual([latest.messages.length, older.messages.length], [30, 4])
    assert.deepEqual(
      [...older.messages, ...latest.messages].map((x) => +x.content),
      Array.from({ length: 34 }, (_, i) => i + 1)
    )
    const newer = await history(c, cid, '?after=' + older.latestCursor)
    assert.deepEqual(newer.messages, latest.messages)
    assert.equal(newer.nextCursor, null)
    assert.equal((await history(c, cid, '?limit=34')).nextCursor, null)
    assert.equal((await history(c, cid, '?limit=-5')).status, 400)
    assert.equal((await history(c, cid, '?cursor=invalid')).status, 400)
    assert.equal((await read(C, cid, older.messages[2]._id)).conversation.unreadCount, 31)
    assert.equal((await read(C, cid, older.messages[3]._id)).conversation.unreadCount, 30)
  })

  await t.test('历史分页在空页、整页和多页边界不漏不重，99+ 未读能回落', async () => {
    const group = await Conversation.create({
      isGroup: true,
      displayName: '分页边界',
      participants: [a, c, d].map((u) => ({ userId: u.id })),
    })
    const createdAt = new Date()
    const rows = Array.from({ length: 101 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      conversationId: group._id,
      senderId: new mongoose.Types.ObjectId(a.id),
      content: '记录 ' + i,
      createdAt,
    }))
    let saved = 0
    for (const count of [0, 1, 29, 30, 31, 34, 35, 101]) {
      if (count > saved) await Message.collection.insertMany(rows.slice(saved, count))
      saved = count
      const ids = []
      let pages = 0
      let cursor
      do {
        const page = await history(c, group.id, cursor ? '?cursor=' + cursor : '')
        ids.unshift(...page.messages.map((m) => m._id))
        cursor = page.nextCursor
        assert.ok(++pages <= 4)
      } while (cursor)
      assert.equal(pages, Math.max(1, Math.ceil(count / 30)))
      assert.deepEqual(
        ids,
        rows.slice(0, count).map((m) => String(m._id))
      )
    }
    assert.equal((await info(c, group.id)).unreadCount, 100)
    const receipt = await read(C, group.id, String(rows[99]._id))
    assert.equal(receipt.conversation.unreadCount, 1)
    assert.equal(receipt.conversation.firstUnreadId, String(rows[100]._id))
  })

  await t.test('连接瞬间发送和立即断开，不丢首条、不残留在线记录', async () => {
    const temp = await createUser('early')
    const cid = (await dm(temp, b)).conversation._id
    const fast = wire(temp)
    const result = new Promise((done) => fast.once('connect', () => done(send(fast, cid, '立即发送'))))
    fast.connect()
    assert.equal((await result).ok, true)
    assert.equal((await history(temp, cid)).messages.length, 1)
    fast.disconnect()
    await until(() => !userSockets.has(temp.id), '首次下线')
    const short = wire(temp)
    short.once('connect', () => short.disconnect())
    const closed = nextEvent(short, 'disconnect')
    short.connect()
    await closed
    await until(() => !userSockets.has(temp.id), '快速关闭')
    assert.equal((await info(b, cid)).peerOnline, false)
  })

  await t.test('最后一个标签页尚未加载完会话就关闭，对方仍会收到下线通知', async (t) => {
    const other = await createUser('multitab')
    await dm(other, c)
    await dm(c, other)
    const online = nextEvent(C, 'presence')
    const established = await connect(other)
    assert.deepEqual((await online)[0], { userId: other.id, status: 'online' })
    let blocked = false
    let resume
    const hold = new Promise((done) => {
      resume = done
    })
    const find = Conversation.find
    const slow = t.mock.method(Conversation, 'find', function (filter, ...args) {
      const query = find.call(this, filter, ...args)
      if (filter['participants.userId'] === other.id) {
        const execute = query.exec.bind(query)
        query.exec = async () => {
          blocked = true
          await hold
          return execute()
        }
      }
      return query
    })
    const opening = wire(other)
    try {
      opening.connect()
      await until(() => blocked, '第二个标签页加载会话')
      established.disconnect()
      await until(() => userSockets.get(other.id)?.size === 1, '关闭第一个标签页')
      const offline = nextEvent(C, 'presence')
      opening.disconnect()
      assert.deepEqual((await offline)[0], { userId: other.id, status: 'offline' })
      assert.equal(userSockets.has(other.id), false)
    } finally {
      slow.mock.restore()
      resume()
    }
  })

  await t.test('插入成功、会话摘要失败，重试恢复且不重复', async (t) => {
    const key = randomUUID()
    const previous = (await info(a, id)).lastMessageId
    const before = await info(b, id)
    const update = Conversation.updateOne
    const fault = t.mock.method(Conversation, 'updateOne', function (...args) {
      if (args[1]?.$set?.lastMessageId) throw Error('模拟摘要失败')
      return update.apply(this, args)
    })
    const result = await send(A, id, '需要重试', key)
    fault.mock.restore()
    assert.equal(result.ok, false)
    assert.equal(result.code, 500)
    const partial = await Message.findOne({ conversationId: id, clientMessageId: key })
    assert.ok(partial)
    assert.deepEqual(await info(b, id), before)
    assert.equal((await history(b, id)).messages.at(-1)._id, previous)
    assert.equal((await read(B, id, partial.id)).code, 400)
    const event = nextEvent(B, 'newMessage')
    const recovery = await send(A, id, '需要重试', key)
    assert.equal(recovery.ok, true)
    assert.equal(recovery.previousMessageId, previous)
    assert.equal((await event)[0].message._id, recovery.message._id)
    assert.equal((await info(b, id)).lastMessageId, recovery.message._id)
    assert.equal((await info(b, id)).unreadCount, before.unreadCount + 1)
    assert.equal(await Message.countDocuments({ conversationId: id, clientMessageId: key }), 1)
  })

  await t.test('Pinia、HTTP 和 Socket 联动', async (t) => {
    const peer = await createUser('web')
    const { chat, socket, user, memory } = await startClient(t, fixture, peer)
    const x = await chat.createConversation({ isGroup: false, recipientId: a.id })
    const y = await chat.createConversation({ isGroup: false, recipientId: b.id })
    const items = () => chat.threads.get(x).messages
    const ready = async () => {
      const online = nextEvent(socket, 'connected')
      socket.connect()
      await online
      await until(() => !chat.isLoadingConversations && !chat.currentThread?.syncing, '恢复同步')
    }
    await t.test('连续切换个人主页，先前的响应不能替换私信收件人', async () => {
      control.holdNextProfile = true
      const first = user.fetchUserProfile(a.name)
      await until(() => control.releaseProfile, '延迟主页响应')
      try {
        await user.fetchUserProfile(b.name)
        assert.equal(user.currentUserProfile._id, b.id)
      } finally {
        control.releaseProfile()
      }
      await first
      assert.equal(user.currentUserProfile._id, b.id)
      assert.equal(user.isLoading, false)
    })

    await t.test('首次打开请求去重，跨会话草稿隔离，延迟确认不清空新草稿', async () => {
      const before = control.historyRequests
      await Promise.all([chat.selectConversation(x), chat.selectConversation(x)])
      assert.equal(control.historyRequests - before, 1)
      chat.setDraft(x, '给 Alice 的内容')
      await chat.selectConversation(y)
      assert.equal(chat.drafts[y], undefined)
      assert.equal(chat.handleSendMessage(x, chat.drafts[x]), false)
      chat.setDraft(y, '给 Ben 的内容')
      await chat.selectConversation(x)
      assert.equal(chat.drafts[x], '给 Alice 的内容')
      assert.ok(chat.handleSendMessage(x, chat.drafts[x]))
      chat.setDraft(x, '新草稿')
      await chat.selectConversation(y)
      await until(() => chat.outbox.length === 0, '回显去重')
      assert.equal(chat.drafts[x], '新草稿')
      assert.equal(chat.drafts[y], '给 Ben 的内容')
      assert.deepEqual(
        items().map((m) => m.content),
        ['给 Alice 的内容']
      )
      assert.equal((await history(peer, y)).messages.length, 0)
      assert.equal((await history(b, y)).status, 403)
    })

    await t.test('同一事件只增加一次未读，选中不直接清零', async () => {
      const msg = await send(A, x, '第二条')
      await until(() => chat.unreadCount === 1, '新消息角标')
      chat.appendIncomingMessage(msg)
      assert.equal(chat.unreadCount, 1)
      await chat.selectConversation(x)
      assert.equal((await info(peer, x)).unreadCount, 1)
      await chat.markRead(x, msg.message._id)
      assert.equal(chat.unreadCount, 0)
    })

    await t.test('断线保留输入，在线恢复后跨页补齐，回复不越过漏收内容', async () => {
      socket.disconnect()
      assert.equal(chat.handleSendMessage(x, chat.drafts[x]), false)
      assert.equal(chat.drafts[x], '新草稿')
      for (let i = 0; i < 36; i++) assert.equal((await send(A, x, '离线 ' + i)).ok, true)
      await ready()
      assert.equal(items().length, 38)
      assert.equal(chat.unreadCount, 36)
      assert.ok(chat.handleSendMessage(x, '我的回复'))
      await until(() => chat.outbox.length === 0, '回复完成')
      assert.equal((await info(peer, x)).unreadCount, 36)
      assert.equal(chat.unreadCount, 36)
      await chat.markRead(x, items().find((m) => m.content === '离线 35')._id)
      assert.equal(chat.unreadCount, 0)
      await chat.fetchConversations()
      await chat.selectConversation(y)
      await chat.selectConversation(x)
      assert.equal(items().length, 39)
      assert.equal(items()[0].content, '给 Alice 的内容')
      assert.equal(items()[38].content, '我的回复')
    })

    await t.test('历史拉取失败不会标为已读，恢复后手动重试', async () => {
      const z = await chat.createConversation({ isGroup: false, recipientId: c.id })
      await dm(c, peer)
      const msg = await send(C, z, '尚未看到')
      control.failHistory = true
      await chat.selectConversation(z)
      control.failHistory = false
      assert.ok(chat.currentThread.error)
      await chat.markRead(z, msg.message._id)
      assert.equal((await info(peer, z)).unreadCount, 1)
      await chat.syncThread(z)
      assert.equal(chat.currentThread.error, '')
      await chat.markRead(z, msg.message._id)
      assert.equal((await info(peer, z)).unreadCount, 0)
    })

    await t.test('旧令牌失效时一次刷新，实时连接和 HTTP 均恢复', async () => {
      control.refreshToken = peer.refreshToken
      socket.disconnect()
      user.setAccessToken(jwt.sign({ userId: peer.id }, process.env.JWT_SECRET, { expiresIn: -1 }))
      const before = control.refreshRequests
      await ready()
      await chat.fetchConversations()
      assert.equal(control.refreshRequests, before + 1)
      assert.equal(chat.connection, 'ready')
      assert.equal(chat.listError, '')
      assert.equal(socket.connected, true)
    })

    await t.test('首次联系时旧快照不得盖过连续到达的 8 条消息', async () => {
      const newcomer = await createUser('newpeer')
      const incoming = await connect(newcomer)
      const cid = (await dm(newcomer, peer)).conversation._id
      control.holdNextDetail = true
      await send(incoming, cid, '1')
      await until(() => control.releaseDetail, '延迟首条消息的会话响应')
      try {
        for (let i = 2; i <= 8; i++) await send(incoming, cid, String(i))
        await until(() => chat.threads.get(cid)?.messages.length === 8, '连发八条')
      } finally {
        control.releaseDetail()
      }
      await until(() => chat.conversationsMap.get(cid)?.unreadCount === 8, '追平首条会话快照')
      await chat.selectConversation(cid)
      assert.equal(chat.currentConversation.lastMessageSnippet, '8')
      await chat.markRead(cid, chat.currentThread.messages[7]._id)

      // 模拟第 9 条消息保存后、摘要与推送前中断。
      await Message.create({ conversationId: cid, senderId: newcomer.id, content: '9', clientMessageId: randomUUID() })
      assert.equal((await history(peer, cid)).messages.length, 8)
      assert.equal((await info(peer, cid)).unreadCount, 0)
      await send(incoming, cid, '10')
      await until(() => chat.currentThread.messages.length === 10 && chat.unreadCount === 2, '检测断档后自动补齐')
      assert.deepEqual(
        chat.currentThread.messages.map((m) => m.content),
        Array.from({ length: 10 }, (_, i) => String(i + 1))
      )
      assert.equal(chat.currentConversation.firstUnreadId, chat.currentThread.messages[8]._id)
    })

    await t.test('HTTP 在断线期间能加载历史时，恢复连接仍会补齐后续消息', async () => {
      await chat.selectConversation(x)
      socket.disconnect()
      await chat.selectConversation(null)
      await chat.selectConversation(x)
      assert.equal(chat.currentThread.stale, false)
      await send(A, x, '握手之前')
      await ready()
      assert.equal(items().at(-1).content, '握手之前')
      assert.equal(chat.currentConversation.unreadCount, 1)
    })

    await t.test('首次握手晚于空会话的 HTTP 请求，仍从第一条开始补齐多页', async () => {
      await dm(b, peer)
      socket.disconnect()
      chat.connection = 'connecting'
      await chat.selectConversation(y)
      assert.equal(chat.currentThread.messages.length, 0)
      assert.equal(chat.currentThread.stale, false)
      for (let i = 0; i < 35; i++) assert.equal((await send(B, y, '握手前 ' + i)).ok, true)
      await ready()
      await until(() => chat.currentThread.messages.length === 35 && !chat.currentThread.syncing, '补齐空会话')
      assert.equal(chat.currentThread.messages[0].content, '握手前 0')
      assert.equal(chat.currentConversation.unreadCount, 35)
      await chat.markRead(y, chat.currentThread.messages[34]._id)
      await chat.selectConversation(x)
    })

    await t.test('确认丢失后原标识重试，待发内容保留且不重复入库', async (t) => {
      const original = Conversation.updateOne
      const fault = t.mock.method(Conversation, 'updateOne', function (...args) {
        if (args[1]?.$set?.lastMessageId) throw Error('模拟会话写入中断')
        return original.apply(this, args)
      })
      chat.setDraft(x, '待确认内容')
      assert.ok(chat.handleSendMessage(x, chat.drafts[x]))
      await until(() => chat.outbox[0]?.status === 'unconfirmed', '未确认状态可重试')
      fault.mock.restore()
      const pending = chat.outbox[0]
      assert.equal(pending.content, '待确认内容')
      assert.ok([...memory.values()].some((raw) => raw.includes('待确认内容')))
      // 写入尚未完成，重连后只能显示一个待确认气泡，不能把它放进已确认的历史。
      socket.disconnect()
      await ready()
      assert.equal(
        items().some((m) => m.content === '待确认内容'),
        false
      )
      assert.equal(chat.outbox[0]?.clientMessageId, pending.clientMessageId)
      assert.notEqual((await info(a, x)).lastMessageSnippet, '待确认内容')
      const notification = nextEvent(A, 'newMessage')
      chat.retryMessage(x, pending.clientMessageId)
      await until(() => !chat.outbox.length, '恢复回执')
      assert.equal((await notification)[0].message._id, items().at(-1)._id)
      assert.equal(items().filter((m) => m.content === '待确认内容').length, 1)
      assert.equal(await Message.countDocuments({ conversationId: x, clientMessageId: pending.clientMessageId }), 1)
    })

    await t.test('提交完成、回执前断线，历史补拉可以确认待发消息，对方只收到一次', async (t) => {
      const original = Conversation.updateOne
      const serverSocket = io.sockets.sockets.get(socket.id)
      const fault = t.mock.method(Conversation, 'updateOne', async function (...args) {
        const result = await original.apply(this, args)
        if (args[1]?.$set?.lastMessageId) serverSocket.disconnect(true)
        return result
      })
      const content = '保存后断开'
      const received = nextEvent(A, 'newMessage')
      const disconnected = nextEvent(socket, 'disconnect')
      assert.ok(chat.handleSendMessage(x, content))
      await disconnected
      fault.mock.restore()
      const { message } = (await received)[0]
      await until(() => chat.outbox[0]?.status === 'unconfirmed', '确认丢失后待用户重试')
      assert.equal(chat.outbox[0].clientMessageId, message.clientMessageId)
      assert.equal(chat.connection, 'offline')
      await ready()
      assert.equal(chat.outbox.length, 0)
      assert.equal(items().at(-1)._id, message._id)
      assert.equal(items().filter((m) => m.content === content).length, 1)
      const duplicate = await send(socket, x, content, message.clientMessageId)
      assert.equal(duplicate.message._id, message._id)
      assert.equal((await history(a, x)).messages.filter((m) => m.content === content).length, 1)
    })

    await t.test('过期令牌遇到多次 HTTP 请求时只刷新一次', async () => {
      const before = control.refreshRequests
      user.setAccessToken(jwt.sign({ userId: peer.id }, process.env.JWT_SECRET, { expiresIn: -1 }))
      await Promise.all([chat.fetchConversations(), chat.syncThread(x)])
      assert.equal(chat.listError, '')
      assert.equal(chat.currentThread.error, '')
      assert.equal(control.refreshRequests, before + 1)
    })

    await t.test('迟到的 401 复用已刷新的凭证，刷新服务临时失败不清空草稿', async () => {
      const before = control.refreshRequests
      user.setAccessToken(jwt.sign({ userId: peer.id }, process.env.JWT_SECRET, { expiresIn: -1 }))
      control.holdNextHistory = true
      const historyRequest = chat.syncThread(x)
      await until(() => control.releaseHistory, '历史请求延迟')
      try {
        await chat.fetchConversations()
      } finally {
        control.releaseHistory()
        control.releaseHistory = undefined
      }
      await historyRequest
      assert.equal(chat.currentThread.error, '')
      assert.equal(control.refreshRequests, before + 1)
      control.failRefresh = true
      assert.equal(await user.ensureValidToken(true), false)
      control.failRefresh = false
      assert.equal(user.isAuthenticated, true)
      assert.equal(chat.drafts[y], '给 Ben 的内容')
    })

    await t.test('收件箱翻页不重复，离线期间第二页的未读数也能同步', async () => {
      const latest = await Message.findOne({ conversationId: x, senderId: a.id }).sort({ createdAt: -1 }).lean()
      await chat.markRead(x, String(latest._id))
      const extras = Array.from({ length: 31 }, (_, n) => ({
        isGroup: true,
        displayName: '临时群' + n,
        participants: [{ userId: peer.id }, { userId: a.id }, { userId: b.id }],
        lastMessageAt: new Date(Date.now() + 10000 + n),
      }))
      await Conversation.insertMany(extras)
      await chat.fetchConversations()
      assert.ok(chat.listCursor)
      const total = await Conversation.countDocuments({ 'participants.userId': peer.id, hiddenFor: { $ne: peer.id } })
      await chat.fetchConversations(true)
      assert.equal(chat.listCursor, null)
      assert.equal(chat.conversationList.length, total)
      socket.disconnect()
      await send(A, x, '第二页的私信')
      await ready()
      await until(() => chat.conversationsMap.get(x).unreadCount === 1, '第二页未读')
      assert.equal(
        chat.unreadCount,
        (await request(peer, '/unread')).unread.reduce((sum, v) => sum + v.unreadCount, 0)
      )
    })

    await t.test('切换账号后不重放旧请求，过期刷新令牌使会话退出并清理本地私信', async () => {
      assert.ok(memory.size > 0)
      const before = control.refreshRequests
      control.holdNextHistory = true
      user.setAccessToken(jwt.sign({ userId: peer.id }, process.env.JWT_SECRET, { expiresIn: -1 }))
      const pending = chat.syncThread(x)
      await until(() => control.releaseHistory, '切号前的历史请求')
      user.setUser({ _id: b.id, username: b.name })
      user.setAccessToken(b.token)
      control.releaseHistory()
      await pending
      assert.equal(control.refreshRequests, before)
      assert.equal(user.user._id, b.id)
      control.refreshToken = jwt.sign({ sessionId: 'expired' }, process.env.JWT_SECRET, { expiresIn: -1 })
      assert.equal(await user.ensureValidToken(true), false)
      assert.equal(user.isAuthenticated, false)
      assert.equal(chat.conversationsMap.size, 0)
      assert.equal(chat.threads.size, 0)
      assert.equal(chat.drafts[x], undefined)
      assert.equal(memory.size, 0)
    })
  })
})
