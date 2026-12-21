// Connectors: the list of AI services Work Mate can talk to (chat and speech), how to build each request, and how to read
// each answer. Pure and testable: nothing here touches the network, a key or a window. The main process (connect.cjs) sends
// the requests, so a loaded avatar model, which runs in the page, can never reach a key.
// Two chat families cover most services: "openai" (OpenAI and everything that copies its shape) and "anthropic"; "gemini" is Google's own.

const { T, t } = require('./i18n.cjs')
const CHAT = [
  { id: 'openai', name: 'OpenAI', family: 'openai', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', name: 'Anthropic (Claude)', family: 'anthropic', base: 'https://api.anthropic.com/v1', model: 'claude-haiku-4-5', keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'gemini', name: 'Google Gemini', family: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.0-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'openrouter', name: 'OpenRouter', family: 'openai', base: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', keyUrl: 'https://openrouter.ai/keys' },
  { id: 'opencode', name: 'OpenCode Zen', family: 'openai', base: 'https://opencode.ai/zen/v1', model: '', keyUrl: 'https://opencode.ai/auth' },
  { id: 'groq', name: 'Groq', family: 'openai', base: 'https://api.groq.com/openai/v1', model: 'llama-3.1-8b-instant', keyUrl: 'https://console.groq.com/keys' },
  { id: 'mistral', name: 'Mistral', family: 'openai', base: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'deepseek', name: 'DeepSeek', family: 'openai', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  { id: 'xai', name: 'xAI (Grok)', family: 'openai', base: 'https://api.x.ai/v1', model: 'grok-3-mini', keyUrl: 'https://console.x.ai' },
  { id: 'together', name: 'Together AI', family: 'openai', base: 'https://api.together.xyz/v1', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', keyUrl: 'https://api.together.ai/settings/api-keys' },
  { id: 'fireworks', name: 'Fireworks AI', family: 'openai', base: 'https://api.fireworks.ai/inference/v1', model: 'accounts/fireworks/models/llama-v3p1-8b-instruct', keyUrl: 'https://fireworks.ai/account/api-keys' },
  { id: 'perplexity', name: 'Perplexity', family: 'openai', base: 'https://api.perplexity.ai', model: 'sonar', keyUrl: 'https://www.perplexity.ai/settings/api' },
  { id: 'ollama', name: 'Ollama (on this PC)', family: 'openai', base: 'http://localhost:11434/v1', model: '', keyUrl: '', local: true },
  { id: 'lmstudio', name: 'LM Studio (on this PC)', family: 'openai', base: 'http://localhost:1234/v1', model: '', keyUrl: '', local: true },
  { id: 'llamacpp', name: 'llama.cpp server (on this PC)', family: 'openai', base: 'http://localhost:8080/v1', model: '', keyUrl: '', local: true },
  { id: 'jan', name: 'Jan (on this PC)', family: 'openai', base: 'http://localhost:1337/v1', model: '', keyUrl: '', local: true },
  { id: 'koboldcpp', name: 'KoboldCpp (on this PC)', family: 'openai', base: 'http://localhost:5001/v1', model: '', keyUrl: '', local: true },
  { id: 'custom-chat', name: 'Other (OpenAI-style address)', family: 'openai', base: '', model: '', keyUrl: '', custom: true },
]

// Speech services turn text into audio. "audio" says how the answer comes back: raw bytes, or base64 inside JSON.
const SPEECH = [
  { id: 'openai-tts', name: 'OpenAI voices', family: 'openai-tts', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'nova', keyUrl: 'https://platform.openai.com/api-keys', keyOf: 'openai' },
  { id: 'elevenlabs', name: 'ElevenLabs', family: 'elevenlabs', base: 'https://api.elevenlabs.io/v1', model: 'eleven_turbo_v2_5', voice: '21m00Tcm4TlvDq8ikWAM', keyUrl: 'https://elevenlabs.io/app/settings/api-keys' },
  { id: 'google-tts', name: 'Google Cloud voices', family: 'google-tts', base: 'https://texttospeech.googleapis.com/v1', model: '', voice: 'en-US-Neural2-F', keyUrl: 'https://console.cloud.google.com/apis/credentials' },
  { id: 'deepgram', name: 'Deepgram Aura', family: 'deepgram', base: 'https://api.deepgram.com/v1', model: 'aura-asteria-en', voice: '', keyUrl: 'https://console.deepgram.com' },
  { id: 'azure-tts', name: 'Microsoft Azure voices', family: 'azure-tts', base: 'https://eastus.tts.speech.microsoft.com', model: '', voice: 'en-US-JennyNeural', keyUrl: 'https://portal.azure.com' },
  { id: 'fish-tts', name: 'Fish Audio', family: 'fish', base: 'https://api.fish.audio/v1', model: 'speech-1.6', voice: '', keyUrl: 'https://fish.audio/go-api/api-keys' },
  { id: 'local-tts', name: 'Local OpenAI-style voice server', family: 'openai-tts', base: 'http://localhost:8880/v1', model: 'kokoro', voice: 'af_heart', keyUrl: '', local: true },
  { id: 'custom-tts', name: 'Other (OpenAI-style voice address)', family: 'openai-tts', base: '', model: '', voice: '', keyUrl: '', custom: true },
]

const MAX_TEXT = 1200 // characters sent for one line of speech or one chat prompt, so a runaway never costs much
const MAX_TOKENS = 220

const find = (list, id) => list.find(entry => entry.id === id) ?? null
const chatProvider = id => find(CHAT, id)
const speechProvider = id => find(SPEECH, id)

// A service address is allowed when it is https, or plain http on this PC. Anything else could leak a key in the clear.
function checkBase(value) {
  let url
  try { url = new URL(String(value).trim()) } catch { return null }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol === 'https:' || (url.protocol === 'http:' && local)) return url.href.replace(/\/+$/, '')
  return null
}

// The settings a person may have changed, applied over a provider's defaults. Returns null when it cannot be used.
function resolve(provider, config = {}) {
  if (!provider) return null
  // A changed address is honoured only for the "on this PC" and "other address" entries, so an imported settings file cannot send a cloud service's key elsewhere.
  const base = checkBase(provider.custom || provider.local ? config.base || provider.base : provider.base)
  if (!base) return null
  return { ...provider, base, model: String(config.model || provider.model || ''), voice: String(config.voice || provider.voice || '') }
}

const clip = text => String(text ?? '').slice(0, MAX_TEXT)

// What to send to a chat service: { url, headers, body } for a system line and one user message. `history` is the earlier
// back-and-forth of the same chat ([{ role: 'user' | 'assistant', text }], oldest first); `maxUser` lets a pasted file through.
function chatRequest(p, key, system, user, history = [], maxUser = MAX_TEXT) {
  const system_ = clip(system), user_ = String(user ?? '').slice(0, maxUser)
  const past = history.filter(m => m && (m.role === 'user' || m.role === 'assistant') && m.text).map(m => ({ role: m.role, text: clip(m.text) }))
  if (p.family === 'anthropic') {
    return {
      url: p.base + '/messages',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: { model: p.model, max_tokens: MAX_TOKENS, system: system_, messages: [...past.map(m => ({ role: m.role, content: m.text })), { role: 'user', content: user_ }] },
    }
  }
  if (p.family === 'gemini') {
    return {
      url: `${p.base}/models/${encodeURIComponent(p.model)}:generateContent`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: { systemInstruction: { parts: [{ text: system_ }] }, contents: [...past.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] })), { role: 'user', parts: [{ text: user_ }] }], generationConfig: { maxOutputTokens: MAX_TOKENS } },
    }
  }
  const headers = { 'content-type': 'application/json' }
  if (key) headers.authorization = 'Bearer ' + key
  return {
    url: p.base + '/chat/completions', headers,
    body: { model: p.model, max_tokens: MAX_TOKENS, messages: [{ role: 'system', content: system_ }, ...past.map(m => ({ role: m.role, content: m.text })), { role: 'user', content: user_ }] },
  }
}

// Asks a service which models it has. OpenAI-style services (Ollama, LM Studio, llama.cpp, Jan, KoboldCpp) answer GET /models.
function modelsRequest(p, key) {
  const headers = {}
  if (key) headers.authorization = 'Bearer ' + key
  return { url: p.base + '/models', headers }
}
// The model names in that answer (at most 50), or [].
function modelNames(json) {
  try {
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : []
    return list.map(m => String(m?.id ?? m?.name ?? m ?? '').trim()).filter(Boolean).slice(0, 50)
  } catch { return [] }
}

// The reply text from a chat answer, or '' when the shape is not one we know.
function chatText(p, json) {
  try {
    if (p.family === 'anthropic') return String(json.content?.find(part => part.type === 'text')?.text ?? '').trim()
    if (p.family === 'gemini') return String(json.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('') ?? '').trim()
    return String(json.choices?.[0]?.message?.content ?? '').trim()
  } catch { return '' }
}

// ---- Tool use: the AI helper that can run actions in other apps. ----
// A conversation is a list of plain turns, the same for every service:
//   { role: 'user', text } | { role: 'assistant', text, calls: [{ id, name, input }] } | { role: 'tool', results: [{ id, name, text }] }
// and tools are [{ name, description, schema }]. These two functions turn that into each family's wire format and back.
const AGENT_TOKENS = 700
const MAX_RESULT = 4000
const MAX_CALLS = 4

// Gemini accepts only a small part of JSON Schema; drop the keys it rejects.
function geminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(geminiSchema)
  if (!schema || typeof schema !== 'object') return schema
  const out = {}
  for (const [k, v] of Object.entries(schema)) if (k !== '$schema' && k !== 'additionalProperties') out[k] = geminiSchema(v)
  return out
}
const emptyObject = { type: 'object', properties: {} }

function agentRequest(p, key, system, turns, tools) {
  const sys = clip(system)
  const result = text => String(text ?? '').slice(0, MAX_RESULT)
  if (p.family === 'anthropic') {
    const messages = turns.map(t => t.role === 'user' ? { role: 'user', content: clip(t.text) }
      : t.role === 'assistant' ? { role: 'assistant', content: [...(t.text ? [{ type: 'text', text: t.text }] : []), ...(t.calls ?? []).map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input ?? {} }))] }
      : { role: 'user', content: t.results.map(r => ({ type: 'tool_result', tool_use_id: r.id, content: result(r.text) })) })
    return {
      url: p.base + '/messages',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: { model: p.model, max_tokens: AGENT_TOKENS, system: sys, messages, tools: tools.map(x => ({ name: x.name, description: x.description, input_schema: x.schema ?? emptyObject })) },
    }
  }
  if (p.family === 'gemini') {
    const contents = turns.map(t => t.role === 'user' ? { role: 'user', parts: [{ text: clip(t.text) }] }
      : t.role === 'assistant' ? { role: 'model', parts: [...(t.text ? [{ text: t.text }] : []), ...(t.calls ?? []).map(c => ({ functionCall: { name: c.name, args: c.input ?? {} } }))] }
      : { role: 'user', parts: t.results.map(r => ({ functionResponse: { name: r.name, response: { result: result(r.text) } } })) })
    return {
      url: `${p.base}/models/${encodeURIComponent(p.model)}:generateContent`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: { systemInstruction: { parts: [{ text: sys }] }, contents, tools: [{ functionDeclarations: tools.map(x => ({ name: x.name, description: x.description, parameters: geminiSchema(x.schema ?? emptyObject) })) }], generationConfig: { maxOutputTokens: AGENT_TOKENS } },
    }
  }
  const messages = [{ role: 'system', content: sys }]
  for (const t of turns) {
    if (t.role === 'user') messages.push({ role: 'user', content: clip(t.text) })
    else if (t.role === 'assistant') messages.push({ role: 'assistant', content: t.text || null, ...(t.calls?.length ? { tool_calls: t.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}) })
    else for (const r of t.results) messages.push({ role: 'tool', tool_call_id: r.id, content: result(r.text) })
  }
  const headers = { 'content-type': 'application/json' }
  if (key) headers.authorization = 'Bearer ' + key
  return {
    url: p.base + '/chat/completions', headers,
    body: { model: p.model, max_tokens: AGENT_TOKENS, messages, tools: tools.map(x => ({ type: 'function', function: { name: x.name, description: x.description, parameters: x.schema ?? emptyObject } })) },
  }
}

// One answer from the service: { text, calls: [{ id, name, input }] } or null when the shape is not one we know. At most MAX_CALLS calls are kept.
function agentTurn(p, json) {
  try {
    let text = '', calls = []
    if (p.family === 'anthropic') {
      if (!Array.isArray(json.content)) return null
      text = json.content.filter(x => x.type === 'text').map(x => x.text ?? '').join('')
      calls = json.content.filter(x => x.type === 'tool_use').map(x => ({ id: String(x.id), name: String(x.name), input: x.input && typeof x.input === 'object' ? x.input : {} }))
    } else if (p.family === 'gemini') {
      const parts = json.candidates?.[0]?.content?.parts
      if (!Array.isArray(parts)) return null
      text = parts.map(x => x.text ?? '').join('')
      calls = parts.filter(x => x.functionCall).map((x, i) => ({ id: 'g' + i, name: String(x.functionCall.name), input: x.functionCall.args && typeof x.functionCall.args === 'object' ? x.functionCall.args : {} }))
    } else {
      const m = json.choices?.[0]?.message
      if (!m) return null
      text = typeof m.content === 'string' ? m.content : ''
      calls = (m.tool_calls ?? []).filter(x => x.function).map(x => {
        let input = {}
        try { const v = JSON.parse(x.function.arguments || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) input = v } catch { /* a call with unreadable arguments runs with none and the tool will say what is missing */ }
        return { id: String(x.id), name: String(x.function.name), input }
      })
    }
    return { text: text.trim(), calls: calls.slice(0, MAX_CALLS) }
  } catch { return null }
}

// What to send to a speech service. `as` is how the answer comes back: 'bytes' or the JSON field holding base64 audio.
function speechRequest(p, key, text) {
  const spoken = clip(text)
  const json = { 'content-type': 'application/json' }
  if (p.family === 'elevenlabs') {
    return { url: `${p.base}/text-to-speech/${encodeURIComponent(p.voice)}`, headers: { ...json, 'xi-api-key': key, accept: 'audio/mpeg' }, body: { text: spoken, model_id: p.model }, as: 'bytes', type: 'audio/mpeg' }
  }
  if (p.family === 'google-tts') {
    return {
      url: `${p.base}/text:synthesize`, headers: { ...json, 'x-goog-api-key': key },
      body: { input: { text: spoken }, voice: { languageCode: p.voice.split('-').slice(0, 2).join('-') || 'en-US', name: p.voice }, audioConfig: { audioEncoding: 'MP3' } },
      as: 'audioContent', type: 'audio/mpeg',
    }
  }
  if (p.family === 'deepgram') {
    return { url: `${p.base}/speak?model=${encodeURIComponent(p.model)}`, headers: { ...json, authorization: 'Token ' + key }, body: { text: spoken }, as: 'bytes', type: 'audio/mpeg' }
  }
  if (p.family === 'azure-tts') {
    const ssml = `<speak version="1.0" xml:lang="en-US"><voice name="${esc(p.voice)}">${esc(spoken)}</voice></speak>`
    return { url: `${p.base}/cognitiveservices/v1`, headers: { 'ocp-apim-subscription-key': key, 'content-type': 'application/ssml+xml', 'x-microsoft-outputformat': 'audio-24khz-48kbitrate-mono-mp3' }, raw: ssml, as: 'bytes', type: 'audio/mpeg' }
  }
  if (p.family === 'fish') {
    return { url: `${p.base}/tts`, headers: { ...json, authorization: 'Bearer ' + key, model: p.model }, body: { text: spoken, ...(p.voice ? { reference_id: p.voice } : {}), format: 'mp3' }, as: 'bytes', type: 'audio/mpeg' }
  }
  const headers = { ...json }
  if (key) headers.authorization = 'Bearer ' + key
  return { url: p.base + '/audio/speech', headers, body: { model: p.model, voice: p.voice, input: spoken, response_format: 'mp3' }, as: 'bytes', type: 'audio/mpeg' }
}

const esc = text => String(text).replace(/[<>&"']/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[ch])

// A short, plain-words reason for a failed call, from the HTTP status. Never includes the key or the service's raw body.
function explain(status) {
  if (status === 401 || status === 403) return T('The service did not accept the key. Check that it is correct and still active.')
  if (status === 404) return T('The service did not recognise the model or address. Check the model name and address.')
  if (status === 429) return T('The service says you have used up your allowance or are going too fast. Try again later.')
  if (status >= 500) return T('The service had a problem. Try again in a moment.')
  return t('The service refused the request (code {code}).', { code: status })
}

module.exports = { CHAT, SPEECH, MAX_TEXT, chatProvider, speechProvider, checkBase, resolve, chatRequest, chatText, modelsRequest, modelNames, agentRequest, agentTurn, speechRequest, explain }
