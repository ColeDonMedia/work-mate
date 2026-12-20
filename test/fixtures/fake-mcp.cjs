// A stand-in for `Tempo.exe --mcp` used by the tests: answers initialize and tools/call over stdin/stdout.
const readline = require('node:readline')
const mode = process.argv[2] ?? 'ok'
if (mode === 'silent') setInterval(() => {}, 1000)
else readline.createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line)
  const reply = result => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n')
  if (m.method === 'initialize') reply({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'tempo' } })
  else if (m.method === 'tools/list') reply({ tools: [
    { name: 'list_projects', description: 'List projects.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    { name: 'start_timer', description: 'Start the timer.', inputSchema: { type: 'object', properties: { project: { type: 'string' } }, required: ['project'] } },
  ] })
  else if (m.method === 'tools/call') {
    if (mode === 'error') return process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'x' } }) + '\n')
    const { name, arguments: a } = m.params
    if (name === 'list_projects') reply({ content: [{ type: 'text', text: 'ok' }], isError: false, structuredContent: { projects: [{ id: 'p1', name: 'Site', client: 'Acme' }] } })
    else reply({ content: [{ type: 'text', text: `${name} ${JSON.stringify(a)}` }], isError: mode === 'refuse' })
  }
})
