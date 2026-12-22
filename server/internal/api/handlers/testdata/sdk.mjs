import vm from 'node:vm'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const origin = process.argv[2]
const sdk = readFileSync('../../../../frontend/public/litegame-sdk.js', 'utf8')
function client(id) {
  const storage = new Map()
  let socket
  const window = {}
  vm.runInNewContext(sdk, {
    window, URL, URLSearchParams, AbortSignal, TextEncoder, console, crypto,
    setTimeout, clearTimeout, setInterval, clearInterval,
    WebSocket: class extends WebSocket { constructor(url) { super(url); socket = this } },
    location: { origin, pathname: '/play/10/index.html', search: '' },
    fetch: (url, opts) => fetch(new URL(url, origin), {
      ...opts, headers: { 'X-Test-User': String(id) }
    }),
    sessionStorage: {
      getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v),
      removeItem: k => storage.delete(k)
    }
  })
  return Object.assign(window.LiteGame, { drop: () => socket.close() })
}
function once(c, event, accept = () => true) {
  return new Promise(resolve => {
    const off = c.on(event, data => { if (accept(data)) { off(); resolve(data) } })
  })
}
const a = client(1), b = client(2), watcher = client(3)
try {
  await a.init()
  await b.init()
  await watcher.init()
  await a.profile.set({level: 5, farm: {crop:"rice"}}, "public")
  await b.profile.set({level: 4}, "friends")
  await assert.rejects(a.profile.get(2), { status: 404 })
  await b.friends.add(1)
  assert.equal((await a.friends.requests()).requests[0].userId, 2)
  await a.friends.respond(2, true)
  assert.equal((await b.friends.online()).players[0].data.farm.crop, "rice")
  assert.equal((await a.profile.batch([2])).players[0].level, 4)
  const offline = once(a,"online", e => e.count === 2)
  b.close()
  await offline
  await a.interaction.send({targetUserId:2,type:"water",data:{land:2}})
  await b.init()
  const mail = (await b.interaction.inbox()).items[0]
  assert.equal(mail.data.land,2)
  await b.interaction.ack([mail.id])
  await b.profile.set({level:555, secret:"hidden"}, "private")
  assert.equal((await a.friends.list()).players.length,0)
  assert.equal((await a.profile.batch([2])).players.length,0)
  await assert.rejects(a.profile.get(2), {status:404})
  await a.daily.checkin()
  assert.equal((await a.daily.get()).remaining,0)
  const world = once(b,"world.message")
  await a.world.send("hello farm")
  assert.equal((await world).text,"hello farm")
  await assert.rejects(b.world.notice("x"), {code:"FORBIDDEN"})
  await a.broadcast.send("news")
  assert.equal((await b.broadcast.history()).messages[0].text,"news")
  await assert.rejects(a.broadcast.send("again"), {code:"RATE_LIMITED"})
  const { code } = await a.room.create({ allowSpectators: true, password: "secret", manualStart: true })
  await b.room.join(code, "secret")
  await assert.rejects(watcher.spectate.join(code), {code:"ROOM_PASSWORD"})
  const view = await watcher.spectate.join(code, "secret")
  assert.equal(view.room.players.length, 2)
  assert.equal((await a.spectate.list()).spectators.length, 1)
  await assert.rejects(watcher.chat.history(), {code:"PLAYER_ONLY"})
  await assert.rejects(watcher.team.join(1), {code:"PLAYER_ONLY"})
  await b.team.join(1)
  await b.team.leave()
  await assert.rejects(b.team.shuffle(), {code:"HOST_ONLY"})
  const teams = (await a.team.shuffle()).players.map(p => p.team)
  assert.equal(new Set(teams).size, 2)
  let privateEvents = 0
  watcher.on("chat.message", () => privateEvents++)
  watcher.on("battle", () => privateEvents++)
  const received = once(b,"chat.message")
  await a.chat.send("hello")
  assert.equal((await received).text, "hello")
  assert.equal((await b.chat.history()).messages.length, 1)
  a.game.send({private:true})
  await assert.rejects(b.game.countdown(500), { code: 'HOST_ONLY' })
  const playing = once(b, 'room', r => r.state === 'playing')
  const { startsAt } = await a.game.countdown(500)
  assert.ok(startsAt > a.time.now())
  await playing
  await assert.rejects(b.state.set({}), { code: 'HOST_ONLY' })
  await assert.rejects(b.turn.next(), {code:"HOST_ONLY"})
  assert.equal((await a.turn.next(2, 5000)).turn.userId, 2)
  assert.equal((await a.turn.timer(0)).turn.deadline, 0)
  assert.equal((await a.turn.next()).turn.userId, 1)
  const observed = once(watcher,"state.sync")
  const updated = once(b, 'state.sync')
  const { revision } = await a.state.set({ score: 4, old: 1 })
  assert.equal((await updated).state.score, 4)
  assert.equal((await observed).state.score, 4)
  assert.equal(privateEvents, 0)
  await assert.rejects(watcher.state.set({}), {code:"NOT_IN_ROOM"})
  await a.state.patch({ score: 7, old: null }, revision)
  await assert.rejects(a.state.patch({score: 9}, revision), { code: 'STALE_STATE' })
  const restored = once(b, 'reconnected')
  b.drop()
  const { snapshot } = await restored
  assert.equal(snapshot.state.score, 7)
  assert.equal(snapshot.state.old, undefined)
  await a.room.restart()
  assert.equal((await b.state.get()).state, null)
  assert.equal((await a.room.info()).turn.number, 0)
  await assert.rejects(b.game.result([2]), {code:"HOST_ONLY"})
  await assert.rejects(a.game.result([3]), {code:"INVALID_PARAM"})
  await a.game.result([1])
  await assert.rejects(a.game.result([1]), {code:"INVALID_STATE"})
  assert.equal((await a.game.history()).results[0].outcome, "win")
  assert.equal((await b.game.history()).results[0].outcome, "loss")
  assert.equal((await watcher.game.history()).results.length, 0)
  await watcher.spectate.leave()
  await a.room.start()
  await a.game.result([])
  assert.equal((await b.game.history()).results[0].outcome, "draw")
  await a.room.start()
  await a.room.end()
  await a.game.countdown(500)
  await b.room.leave()
  await new Promise(resolve => setTimeout(resolve, 600))
  assert.equal((await a.room.info()).state, 'waiting')
} finally {
  a.close()
  b.close()
  watcher.close()
}
