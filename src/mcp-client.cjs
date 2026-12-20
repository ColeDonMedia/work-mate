// A tiny MCP client: starts a program that speaks MCP over stdin/stdout (Tempo's `--mcp`, Frostcap's `frostcap-mcp`). callTool makes
// one call and stops the program; openSession keeps it running for a list of its tools and many calls (the AI helper uses that).
// Nothing here touches the network.
const { spawn } = require('node:child_process')

const MAX_BUFFER = 2 * 1024 * 1024

function shape(message) {
  if (message.error) return { ok: false, error: 'rejected' }
  const r = message.result ?? {}
  return { ok: true, isError: !!r.isError, text: (r.content ?? []).map(c => c.text ?? '').join('\n'), data: r.structuredContent }
}

// Starts the program and says hello. Resolves { ok: true, session } or { ok: false, error } (a short code, never a path).
// session: tools() -> { ok, tools }, call(tool, input, { timeoutMs }) -> { ok, isError, text, data } | { ok: false, error }, close(), alive.
function openSession(command, args, { timeoutMs = 15000, spawnFn = spawn, env } = {}) {
  return new Promise(resolve => {
    let child, buffer = '', nextId = 1, alive = true
    const pending = new Map()
    const end = reason => {
      alive = false
      for (const { done, timer } of pending.values()) { clearTimeout(timer); done({ ok: false, error: reason }) }
      pending.clear()
      try { child?.stdin.end(); child?.kill() } catch { /* already gone */ }
    }
    const send = message => { try { child.stdin.write(JSON.stringify(message) + '\n') } catch { end('closed') } }
    // One request, one answer (or a timeout). `shaper` turns the raw JSON-RPC message into the result.
    const request = (method, params, shaper, wait) => new Promise(done => {
      if (!alive) return done({ ok: false, error: 'closed' })
      const id = nextId++
      const timer = setTimeout(() => { pending.delete(id); done({ ok: false, error: 'timeout' }) }, wait)
      pending.set(id, { done: message => done(shaper(message)), timer })
      send({ jsonrpc: '2.0', id, method, params })
    })
    const session = {
      get alive() { return alive },
      tools: () => request('tools/list', {}, m => (m.error ? { ok: false, error: 'rejected' } : { ok: true, tools: Array.isArray(m.result?.tools) ? m.result.tools : [] }), timeoutMs),
      call: (tool, input, options = {}) => request('tools/call', { name: tool, arguments: input ?? {} }, shape, options.timeoutMs ?? timeoutMs),
      close: () => end('closed'),
    }
    try { child = spawnFn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, ...(env ? { env } : {}) }) } catch { return resolve({ ok: false, error: 'start' }) }
    let opened = false
    const failOpen = error => { if (!opened) { opened = true; end(error); resolve({ ok: false, error }) } }
    child.on('error', () => (opened ? end('closed') : failOpen('start')))
    child.on('exit', () => (opened ? end('closed') : failOpen('closed')))
    child.stdin.on('error', () => (opened ? end('closed') : failOpen('closed')))
    child.stdout.on('data', chunk => {
      buffer += chunk.toString('utf8')
      if (buffer.length > MAX_BUFFER) return opened ? end('too-large') : failOpen('too-large')
      let at
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim()
        buffer = buffer.slice(at + 1)
        if (!line) continue
        let message
        try { message = JSON.parse(line) } catch { continue }
        const waiting = pending.get(message.id)
        if (waiting) { pending.delete(message.id); clearTimeout(waiting.timer); waiting.done(message) }
      }
    })
    request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'work-mate', version: '1' } }, m => m, timeoutMs).then(m => {
      if (opened) return
      if (m.error || m.ok === false) return failOpen(m.ok === false ? m.error : 'rejected')
      opened = true
      send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      resolve({ ok: true, session })
    })
  })
}

// One call: start, call, stop. Resolves { ok, text, data, isError } or { ok: false, error }. Always ends the program.
async function callTool(command, args, tool, input, { timeoutMs = 15000, spawnFn = spawn } = {}) {
  const opened = await openSession(command, args, { timeoutMs, spawnFn })
  if (!opened.ok) return opened
  try { return await opened.session.call(tool, input, { timeoutMs }) } finally { opened.session.close() }
}

module.exports = { callTool, openSession }
