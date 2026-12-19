// A tiny MCP client: starts a program that speaks MCP over stdin/stdout (Tempo's `--mcp`), says hello, makes one tool call,
// and stops the program. Used so Work Mate can ask Tempo to start or stop its timer. Nothing here touches the network.
const { spawn } = require('node:child_process')

// Resolves { ok, text, data, isError } or { ok: false, error } (a short code, never a path). Always ends the child.
function callTool(command, args, tool, input, { timeoutMs = 15000, spawnFn = spawn } = {}) {
  return new Promise(resolve => {
    let child, buffer = '', done = false, step = 0
    const finish = result => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { child?.stdin.end(); child?.kill() } catch { /* already gone */ }
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), timeoutMs)
    const send = message => child.stdin.write(JSON.stringify(message) + '\n')
    try { child = spawnFn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }) } catch { return finish({ ok: false, error: 'start' }) }
    child.on('error', () => finish({ ok: false, error: 'start' }))
    child.on('exit', () => finish({ ok: false, error: 'closed' }))
    child.stdin.on('error', () => finish({ ok: false, error: 'closed' }))
    child.stdout.on('data', chunk => {
      buffer += chunk.toString('utf8')
      if (buffer.length > 2 * 1024 * 1024) return finish({ ok: false, error: 'too-large' })
      let at
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim()
        buffer = buffer.slice(at + 1)
        if (!line) continue
        let message
        try { message = JSON.parse(line) } catch { continue }
        if (message.id === 1 && step === 0) {
          step = 1
          send({ jsonrpc: '2.0', method: 'notifications/initialized' })
          send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: input ?? {} } })
        } else if (message.id === 2) {
          if (message.error) return finish({ ok: false, error: 'rejected' })
          const r = message.result ?? {}
          return finish({ ok: true, isError: !!r.isError, text: (r.content ?? []).map(c => c.text ?? '').join('\n'), data: r.structuredContent })
        }
      }
    })
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'work-mate', version: '1' } } })
  })
}

module.exports = { callTool }
