(() => {
  'use strict'
  const listeners = new Map(), pending = new Map()
  let lastPong, socket, key, seat, heartbeat, retry, generation = 0, seq = 0, offset = 0
  const on = (name, fn) => {
    if (!listeners.has(name)) listeners.set(name, new Set())
    listeners.get(name).add(fn)
    return () => listeners.get(name).delete(fn)
  }
  function emit(name, data) {
    for (const fn of listeners.get(name) || []) {
      try { fn(data) } catch (e) { console.error(e) }
    }
  }
  function remember(data) {
    seat = data && { code: data.code, resumeToken: data.resumeToken }
    try {
      if (seat) sessionStorage.setItem(key, JSON.stringify(seat))
      else sessionStorage.removeItem(key)
    } catch {}
  }
  function send(msg) {
    if (socket?.readyState !== 1) throw Error('Disconnected')
    const raw = JSON.stringify(msg)
    if (new TextEncoder().encode(raw).length > 65536) throw Error('Message exceeds 64 KiB')
    socket.send(raw)
  }
  function request(type, data = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq
      send({ type, data, id })
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(Error(type + ' timed out'))
      }, 10000)
      pending.set(id, { type, resolve, reject, timer })
    })
  }
  function receive(event) {
    const { type, data, id, ok, error } = JSON.parse(event.data)
    if (type === 'ack') {
      const p = pending.get(id)
      if (!p) return
      clearTimeout(p.timer)
      pending.delete(id)
      if (!ok) return p.reject(Object.assign(Error(error.message), error))
      if (data?.resumeToken) remember(data)
      if (['room.leave', 'room.dismiss'].includes(p.type)) remember(null)
      p.resolve(data)
      return
    }
    if (type === 'pong') lastPong = Date.now()
    if (type === 'matched') remember(data)
    if (type === 'room' && data.disbanded && data.code === seat?.code) remember(null)
    emit(type, data)
  }
  function stop() {
    generation++
    clearInterval(heartbeat)
    clearTimeout(retry)
    const old = socket
    socket = null
    old?.close()
    for (const p of pending.values()) {
      clearTimeout(p.timer)
      p.reject(Error('Disconnected'))
    }
    pending.clear()
  }
  async function syncTime() {
    const start = Date.now()
    const { serverTime } = await request('time.sync')
    offset = serverTime - (start + Date.now()) / 2
    return offset
  }
  let api
  async function init(options = {}) {
    stop()
    const gameId = Number(options.gameId ?? location.pathname.match(/^\/play\/(\d+)/)?.[1])
    if (!Number.isSafeInteger(gameId) || gameId <= 0) throw Error('gameId required')
    const token = options.token ?? new URLSearchParams(location.search).get('token')
    api = async (path, method = "GET", body) => {
      const headers = token ? { Authorization: "Bearer " + token } : {}
      if (body !== undefined) headers["Content-Type"] = "application/json"
      const response = await fetch("/api/game/" + gameId + "/" + path, {
        method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000)
      })
      const result = await response.json()
      if (!response.ok || result.code !== 0)
        throw Object.assign(Error(result.message || response.statusText), { code: result.error, status: response.status })
      return result.data
    }
    if (options.httpOnly) return
    key = "litegame:seat:" + gameId
    seat = null
    try { seat = JSON.parse(sessionStorage.getItem(key)) } catch {}
    const gen = generation
    let delay = 500
    function schedule() {
      if (gen !== generation || options.reconnect === false) return
      clearTimeout(retry)
      retry = setTimeout(() => connect().catch(e => {
        if (gen !== generation) return
        emit('error', e)
        schedule()
      }), delay)
      delay = Math.min(5000, delay * 2)
    }
    async function connect() {
      const res = await fetch('/api/game/' + gameId + '/ws-ticket', {
        method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {},
        signal: AbortSignal.timeout(10000)
      })
      if (!res.ok) throw Error('Ticket HTTP ' + res.status)
      const ticket = (await res.json()).data.ticket
      if (gen !== generation) throw Error('Stopped')
      const url = new URL('/ws/game', location.origin)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      url.search = new URLSearchParams({ gameId, ticket })
      const ws = socket = new WebSocket(url)
      ws.onmessage = e => { if (socket === ws) receive(e) }
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => ws.close(), 10000)
          ws.onopen = () => { clearTimeout(timer); resolve() }
          ws.onclose = () => {
            clearTimeout(timer)
            reject(Error('Socket closed'))
            if (socket !== ws) return
            clearInterval(heartbeat)
            for (const p of pending.values()) {
              clearTimeout(p.timer)
              p.reject(Error('Disconnected'))
            }
            pending.clear()
            socket = null
            emit('disconnect')
            schedule()
          }
        })
        lastPong = Date.now()
        heartbeat = setInterval(() => {
          if (Date.now() - lastPong > 35000) return ws.close()
          if (ws.readyState === 1) ws.send('{"type":"ping"}')
        }, 20000)
        await syncTime()
        if (seat) {
          try {
            let room
            const deadline = Date.now() + 65000
            while (!room) {
              if (ws !== socket) throw Error('Stopped')
              try { room = await request('room.resume', seat) }
              catch (e) {
                if (e.code !== 'SEAT_ACTIVE' || Date.now() >= deadline) throw e
                await new Promise(resolve => setTimeout(resolve, 1500))
              }
            }
            const snapshot = await request('state.get')
            emit('state.sync', snapshot)
            emit('reconnected', { room, snapshot })
          } catch (e) {
            if (e.code !== 'RESUME_EXPIRED') throw e
            remember(null)
            emit('resumeFailed', e)
          }
        }
        delay = 500
        emit('connected')
      } catch (e) {
        ws.close()
        throw e
      }
    }
    await connect()
  }
  const room = {
    ready: (ready = true) => request('ready', { ready }),
    join: (code, password = '') => request('room.join', { code, password }),
    lock: locked => request('room.lock', { locked })
  }
  for (const op of ['create','update','list','info','start','restart','end','leave','dismiss'])
    room[op] = data => request('room.' + op, data)
  for (const op of ['invite','kick','transfer'])
    room[op] = userId => request('room.' + op, { userId })
  window.LiteGame = {
    init, on, request, room, close: stop,
    time: { sync: syncTime, now: () => Date.now() + offset },
    match: { join: data => request('match.join', data), cancel: () => request('match.cancel') },
    state: {
      get: () => request('state.get'),
      sync: () => request('state.sync'),
      set: (state, revision) => request('state.set', { state, revision }),
      patch: (patch, revision) => request('state.patch', { patch, revision })
    },
    players: {
      me: () => api("players/me"),
      get: id => api("players/" + Number(id)),
      search: (q, offset = 0) => api("players/search?" + new URLSearchParams({ q, offset })),
      recommend: () => api("players/recommend")
    },
    profile: {
      get: id => api(id == null ? "profile" : "profiles/" + Number(id)),
      set: (data, visibility = "private") => api("profile", "PUT", { data, visibility }),
      batch: userIds => api("profiles/batch", "POST", { userIds }),
      random: () => api("profiles/random")
    },
    friends: {
      list: (sort = "lastSeen", offset = 0) => api("friends?" + new URLSearchParams({ sort, offset })),
      online: () => api("friends/online"),
      add: userId => api("friends/requests", "POST", { userId }),
      requests: () => api("friends/requests"),
      respond: (userId, accept) => api("friends/requests/respond", "POST", { userId, accept }),
      batch: (userIds, accept) => api("friends/requests/batch", "POST", { userIds, accept }),
      remove: id => api("friends/" + Number(id), "DELETE"),
      status: id => api("friends/" + Number(id) + "/status")
    },
    interaction: {
      send: options => {
        const requestId = options.requestId ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-")
        return api("interactions", "POST", { ...options, requestId })
      },
      inbox: (before = "") => api("interactions/inbox?before=" + encodeURIComponent(before)),
      history: (before = "") => api("interactions/history?before=" + encodeURIComponent(before)),
      ack: ids => api("interactions/ack", "POST", { ids }),
      status: (targetUserId, type) => api("interactions/status?" + new URLSearchParams({ targetUserId, type })),
      visitors: (before = "") => api("visitors?before=" + encodeURIComponent(before))
    },
    daily: {
      get: (key = "checkin") => api("daily?key=" + encodeURIComponent(key)),
      status: key => api("daily/status?key=" + encodeURIComponent(key)),
      increment: key => api("daily/increment", "POST", { key }),
      checkin: () => api("daily/checkin", "POST")
    },
    world: {
      send: text => request("world.send", { text }),
      history: () => request("world.history"),
      notice: text => request("world.notice", { text }),
      notices: () => request("notice.history")
    },
    broadcast: {
      send: text => request("broadcast.send", { text }),
      history: () => request("broadcast.history")
    },
    spectate: {
      join: (code, password = "") => request("spectate.join", { code, password }),
      leave: () => request("spectate.leave"),
      list: () => request("spectate.list")
    },
    team: {
      join: team => request("team.join", { team }),
      leave: () => request("team.leave"),
      shuffle: (teams = 2) => request("team.shuffle", { teams })
    },
    chat: {
      send: text => request("chat.send", { text }),
      quick: text => request("chat.quick", { text }),
      emoji: text => request("chat.emoji", { text }),
      history: () => request("chat.history")
    },
    turn: {
      next: (userId = 0, durationMs = 0) => request("turn.next", { userId, durationMs }),
      timer: durationMs => request("turn.timer", { durationMs })
    },
    game: {
      result: winners => request("game.result", { winners }),
      history: () => request("game.history"),
      countdown: (durationMs = 3000) => request('game.countdown', { durationMs }),
      send: (data, to) => send({ type: 'battle.send', data, to }),
      onMessage: fn => on('battle', fn)
    }
  }
})()
