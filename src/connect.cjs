// Connect: sends the requests that connectors.cjs builds and hands back plain results. Main process only.
// A key is read from the key store for each call and never leaves this file: errors are turned into short plain sentences
// that never contain the key or the service's raw reply. Redirects are refused so a key cannot be forwarded to another host.
const { T } = require('./i18n.cjs')
const { chatProvider, speechProvider, resolve, chatRequest, chatText, modelsRequest, modelNames, agentRequest, agentTurn, speechRequest, explain } = require('./connectors.cjs')

const TIMEOUT_MS = 20000
const MAX_AUDIO = 8 * 1024 * 1024

// deps: fetch (global fetch or a fake), keys (key-store), config() -> { chat: {provider, model, base}, speech: {provider, voice, model, base} }
function createConnect({ fetch, keys, config }) {
  async function send(request) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const response = await fetch(request.url, {
        method: request.method ?? 'POST', headers: request.headers, redirect: 'error', signal: controller.signal,
        body: request.method === 'GET' ? undefined : (request.raw ?? JSON.stringify(request.body)),
      })
      if (!response.ok) return { ok: false, error: explain(response.status), status: response.status }
      return { ok: true, response }
    } catch (error) {
      return { ok: false, error: error?.name === 'AbortError' ? T('The service took too long to answer.') : T('Could not reach the service. Check the address and your connection.') }
    } finally { clearTimeout(timer) }
  }

  // Looks up the chosen provider, its settings and its key. `needsKey` is false for services on this PC.
  async function setup(kind) {
    const chosen = (config() ?? {})[kind] ?? {}
    const p = resolve(kind === 'chat' ? chatProvider(chosen.provider) : speechProvider(chosen.provider), chosen)
    if (!p) return { error: chosen.provider ? T('The service address is not usable. It must start with https://.') : T('No service is chosen yet.') }
    const key = await keys.get(p.keyOf ?? p.id)
    if (!key && !p.local) return { error: T('No key is saved for this service.') }
    if (kind === 'chat' && !p.model) return { error: T('Type the name of the model to use.') }
    return { p, key }
  }

  return {
    // One short reply to a system line and a user message. `history` (earlier messages of the same chat) and `maxUser` are optional.
    async chat(system, user, { history = [], maxUser } = {}) {
      const s = await setup('chat')
      if (s.error) return { ok: false, error: s.error }
      const sent = await send(chatRequest(s.p, s.key, system, user, history, maxUser))
      if (!sent.ok) return sent
      const text = chatText(s.p, await sent.response.json().catch(() => ({})))
      return text ? { ok: true, text } : { ok: false, error: T('The service answered, but with nothing readable.') }
    },
    // The models a chosen service says it has (for a program on this PC: what is installed). Needs no model name first.
    async models() {
      const chosen = (config() ?? {}).chat ?? {}
      const p = resolve(chatProvider(chosen.provider), chosen)
      if (!p) return { ok: false, error: chosen.provider ? T('The service address is not usable. It must start with https://.') : T('No service is chosen yet.') }
      const key = await keys.get(p.keyOf ?? p.id)
      if (!key && !p.local) return { ok: false, error: T('No key is saved for this service.') }
      const sent = await send({ ...modelsRequest(p, key), method: 'GET' })
      if (!sent.ok) return sent
      const names = modelNames(await sent.response.json().catch(() => null))
      return names.length ? { ok: true, models: names } : { ok: false, error: T('No models were found. Is the program running and does it have a model?') }
    },
    // One step of the AI helper: the whole conversation so far plus the tools it may use. Resolves { ok, text, calls }.
    // A service that refuses the tool list (some small or local models) gets a plain sentence, not a vague failure.
    async turn(system, turns, tools) {
      const s = await setup('chat')
      if (s.error) return { ok: false, error: s.error }
      const sent = await send(agentRequest(s.p, s.key, system, turns, tools))
      if (!sent.ok) return sent.status === 400 || sent.status === 422 ? { ok: false, error: T('This service cannot run actions. Choose another service on the Connect tab.') } : sent
      const answer = agentTurn(s.p, await sent.response.json().catch(() => null))
      if (!answer || (!answer.text && !answer.calls.length)) return { ok: false, error: T('The service answered, but with nothing readable.') }
      return { ok: true, ...answer }
    },
    // Audio for a line of text: { ok, bytes, type }.
    async speak(text) {
      const s = await setup('speech')
      if (s.error) return { ok: false, error: s.error }
      const request = speechRequest(s.p, s.key, text)
      const sent = await send(request)
      if (!sent.ok) return sent
      let bytes
      if (request.as === 'bytes') bytes = Buffer.from(await sent.response.arrayBuffer())
      else bytes = Buffer.from(String((await sent.response.json().catch(() => ({})))[request.as] ?? ''), 'base64')
      if (!bytes.length) return { ok: false, error: T('The service answered, but with no sound.') }
      if (bytes.length > MAX_AUDIO) return { ok: false, error: T('The sound was too large to play.') }
      return { ok: true, bytes, type: request.type }
    },
    // A cheap check that a chosen service and key work.
    async test(kind) {
      if (kind === 'speech') { const done = await this.speak('Hello!'); return done.ok ? { ok: true } : done }
      const done = await this.chat('Reply with one short friendly word.', 'Hi')
      return done.ok ? { ok: true } : done
    },
  }
}

module.exports = { createConnect }
