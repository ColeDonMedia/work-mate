// The Work Mate panel page: draws the state the main process sends (timer, to-do, stats, connections, settings) and sends
// every change back as a named call. It never holds an API key: the key box is cleared the moment a key is saved.
import { t, setLanguage, applyDocument } from './i18n.cjs'

setLanguage(window.panel.lang)
applyDocument(document)

const $ = id => document.getElementById(id)
const TABS = ['timer', 'todo', 'stats', 'connect', 'settings']
let state = null, tab = 'timer', length = 25, editing = false
const statusLine = $('status')

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === 'text') node.textContent = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else if (value === true) node.setAttribute(key, '')
    else if (value !== false && value != null) node.setAttribute(key, value)
  }
  node.append(...kids.flat().filter(Boolean))
  return node
}
const say = (text, error = false) => { statusLine.textContent = text; statusLine.classList.toggle('error', error) }
const minutes = n => t('{n} min', { n })
const clockText = seconds => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

async function call(name, ...args) {
  const answer = await window.panel.call(name, ...args)
  if (answer?.state) { state = answer.state; draw() }
  return answer
}

function pick(name) {
  tab = TABS.includes(name) ? name : 'timer'
  for (const id of TABS) {
    $('tab-' + id).setAttribute('aria-selected', String(id === tab))
    $('tab-' + id).tabIndex = id === tab ? 0 : -1
    $('page-' + id).hidden = id !== tab
  }
  if (state) draw()
}
for (const id of TABS) {
  $('tab-' + id).addEventListener('click', () => pick(id))
  $('tab-' + id).addEventListener('keydown', event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    const next = TABS[(TABS.indexOf(id) + step + TABS.length) % TABS.length]
    pick(next); $('tab-' + next).focus()
  })
}

// ---- Timer
function drawTimer() {
  const f = state.focus
  const running = f.phase !== 'idle'
  $('time').textContent = clockText(running ? f.remaining : length * 60)
  $('phase').textContent = f.phase === 'focus' ? t('Focus') : f.phase === 'break' ? (f.long ? t('Long break') : t('Break')) : t('Ready')
  $('arc').style.strokeDashoffset = running && f.total ? String(326.7 * (1 - f.remaining / f.total)) : '0'
  $('start').hidden = running; $('stop').hidden = !running; $('skip').hidden = f.phase !== 'focus'
  const box = $('lengths')
  if (!box.children.length || box.dataset.for !== state.focusChoices.join()) {
    box.dataset.for = state.focusChoices.join(); box.replaceChildren()
    for (const m of state.focusChoices) box.append(el('button', { type: 'button', 'data-m': m, text: minutes(m), onclick: () => { length = m; drawTimer() } }))
  }
  for (const b of box.children) { b.setAttribute('aria-pressed', String(Number(b.dataset.m) === length)); b.disabled = running }
  const quiet = $('quiet')
  if (!quiet.children.length) {
    quiet.append(el('option', { value: 0, text: t('Off') }), ...state.quietChoices.map(m => el('option', { value: m, text: minutes(m) })))
    quiet.addEventListener('change', () => call('quiet', Number(quiet.value)).then(() => say(Number(quiet.value) ? t('Quiet mode is on.') : t('Quiet mode is off.'))))
  }
  if (!f.quiet) quiet.value = '0'
}
$('start').addEventListener('click', () => call('focusStart', length))
$('stop').addEventListener('click', () => call('focusStop'))
$('skip').addEventListener('click', () => call('focusSkip'))

// ---- To-do
function drawTodo() {
  const w = state.work
  $('goal-line').hidden = !w.goal
  if (w.goal) { $('goal-text').textContent = w.goal.text; $('goal-done').checked = w.goal.done }
  const list = $('tasks')
  list.replaceChildren(...w.tasks.map(task => el('li', { class: task.done ? 'done' : '' },
    el('label', {}, el('input', { type: 'checkbox', checked: task.done, onchange: () => call('toggleTask', task.id) }), el('span', { text: task.text })),
    el('button', { type: 'button', 'aria-label': t('Delete task'), title: t('Delete task'), text: '✕', onclick: () => call('removeTask', task.id) }))))
  $('tasks-empty').hidden = w.tasks.length > 0
  $('clear-done').disabled = !w.tasks.some(task => task.done)
}
$('goal-form').addEventListener('submit', event => { event.preventDefault(); call('setGoal', $('goal').value).then(() => { $('goal').value = ''; say(t('Goal saved.')) }) })
$('goal-done').addEventListener('change', () => call('toggleGoal'))
$('task-form').addEventListener('submit', event => { event.preventDefault(); if ($('task').value.trim()) call('addTask', $('task').value).then(() => { $('task').value = ''; $('task').focus() }) })
$('clear-done').addEventListener('click', () => call('clearDone'))
// Morning plan: up to three lines become tasks, and the first becomes today's goal when there is none.
$('plan-form').addEventListener('submit', async event => {
  event.preventDefault()
  const lines = [1, 2, 3].map(n => $('plan' + n).value.trim()).filter(Boolean)
  if (!lines.length) return
  if (!state.work.goal) await call('setGoal', lines[0])
  for (const line of lines) await call('addTask', line)
  for (const n of [1, 2, 3]) $('plan' + n).value = ''
  say(t('Plan saved.'))
})

// ---- Stats
function drawStats() {
  const w = state.work, d = w.today
  const rows = [
    [t('Focused today'), minutes(d.focus)], [t('Sessions today'), String(d.sessions)], [t('Steady work today'), minutes(d.busy)],
    [t('Tasks done today'), String(d.tasks)], [t('Day streak'), String(w.streak)], [t('Focused this week'), minutes(w.weekFocus)],
  ]
  $('numbers').replaceChildren(...rows.map(([name, value]) => el('div', {}, el('dt', { text: name }), el('dd', { text: value }))))
  const top = Math.max(30, ...w.week.map(day => day.focus))
  const names = new Intl.DateTimeFormat(window.panel.lang, { weekday: 'short' })
  $('bars').replaceChildren(...w.week.map(day => el('div', { class: 'bar', title: `${day.day}: ${minutes(day.focus)}` },
    el('i', { style: `height:${Math.round((day.focus / top) * 100)}%` }), el('span', { text: names.format(new Date(day.day + 'T12:00:00')) }))))
  // The bars carry their numbers in the name too: a title shows only on hover, so a screen reader or keyboard user would never get them.
  $('bars').dataset.label ??= $('bars').getAttribute('aria-label')
  $('bars').setAttribute('aria-label', $('bars').dataset.label + ': ' + w.week.map(day => `${names.format(new Date(day.day + 'T12:00:00'))} ${minutes(day.focus)}`).join(', '))
  $('best').textContent = w.bestHour == null ? t('Your best hour shows up after a few hours of steady work.')
    : t('You work best around {time}.', { time: new Intl.DateTimeFormat(window.panel.lang, { hour: 'numeric' }).format(new Date(2000, 0, 1, w.bestHour)) })
  $('level').textContent = t('Level {level}: {name}', { level: w.level, name: t(w.levelName) }) + ' · ' + t('{n} points', { n: w.xp })
  const goal = state.extras.weekGoal
  $('week-goal').hidden = !goal
  if (goal) $('week-goal').textContent = state.weekSoFar >= goal ? t('Weekly goal reached: {done} of {goal} min this week.', { done: state.weekSoFar, goal }) : t('Weekly goal: {done} of {goal} min so far this week.', { done: state.weekSoFar, goal })
}

// ---- Connect
function providerCard(kind) {
  const c = state.connectors, list = c[kind], config = c.config[kind]
  const chosen = list.find(p => p.id === config.provider)
  const select = el('select', { id: 'prov-' + kind, 'aria-label': t('Service') },
    el('option', { value: '', text: t('Not connected') }), ...list.map(p => el('option', { value: p.id, text: p.name, selected: p.id === config.provider })))
  const model = el('input', { type: 'text', id: 'model-' + kind, value: config.model || chosen?.model || '', autocomplete: 'off', spellcheck: 'false', ...(kind === 'chat' ? { list: 'models-chat' } : {}) })
  const modelList = el('datalist', { id: 'models-chat' })
  const base = el('input', { type: 'text', id: 'base-' + kind, value: config.base || chosen?.base || '', autocomplete: 'off', spellcheck: 'false' })
  const voice = kind === 'speech' ? el('input', { type: 'text', id: 'voice-speech', value: config.voice || chosen?.voice || '', autocomplete: 'off', spellcheck: 'false' }) : null
  const key = el('input', { type: 'password', id: 'key-' + kind, autocomplete: 'off', spellcheck: 'false' })
  const need = chosen && !chosen.local
  const has = chosen && c.hasKey[chosen.keyId]
  const save = () => call('saveConnector', { kind, provider: select.value, model: model.value, base: base.value, voice: voice?.value })
  // Saves a typed key first (then clears the box), then the choices. False when the key could not be stored.
  const commit = async () => {
    if (need && key.value) {
      const r = await call('saveKey', chosen.keyId, key.value); key.value = ''
      if (!r.ok) { say(t('The key could not be saved. This computer may not support encrypted storage.'), true); return false }
    }
    await save()
    return true
  }
  select.addEventListener('change', () => { editing = false; model.value = ''; base.value = ''; if (voice) voice.value = ''; save() })
  const field = (label, input) => el('label', { class: 'field' }, el('span', { text: label }), input)
  return el('div', { class: 'card' },
    el('h3', { text: kind === 'chat' ? t('AI writing and answers') : t('AI voice') }),
    field(t('Service'), select),
    chosen ? [
      field(t('Model'), model), kind === 'chat' ? modelList : null, voice ? field(t('Voice'), voice) : null,
      chosen.custom || chosen.local ? field(t('Address'), base) : null,
      need ? field(has ? t('API key (saved, enter a new one to replace)') : t('API key'), key) : null,
      el('div', { class: 'row' },
        el('button', { type: 'button', text: t('Save'), onclick: async () => { if (await commit()) say(t('Saved.')) } }),
        has ? el('button', { type: 'button', text: t('Remove key'), onclick: async () => { await call('removeKey', chosen.keyId); say(t('Key removed.')) } }) : null,
        chosen.hasKeyPage && need ? el('button', { type: 'button', text: t('Get a key'), onclick: () => call('openKeyPage', chosen.id) }) : null,
        kind === 'chat' && chosen.local ? el('button', { type: 'button', text: t('Find installed models'), onclick: async () => {
          say(t('Looking…')); if (!(await commit())) return
          const r = await call('models')
          if (!r.ok) { say(t(r.error || 'That did not work.'), true); return }
          modelList.replaceChildren(...r.models.map(name => el('option', { value: name })))
          if (!model.value || !r.models.includes(model.value)) model.value = r.models[0]
          say(t('Models found: {n}. Click the Model box to pick one.', { n: r.models.length }))
        } }) : null,
        el('button', { type: 'button', text: t('Test'), onclick: async () => {
          say(t('Testing…')); if (!(await commit())) return
          const r = await call('test', kind)
          say(r.ok ? t('It works.') : t(r.error || 'The test failed.'), !r.ok)
        } })),
    ] : null)
}
// "What are you working on?" for Tempo: pick one of Tempo's own projects, then Start or Stop Tempo's real timer.
// Tempo has the last word: if its "AI changes" switch is off, or it is an older version, its message is shown as it is.
let tempoProjects = null, tempoPick = '', tempoTask = ''
function trackBox() {
  const run = async (action, extra, okText) => { const r = await call('app', 'tempo', action, extra); say(r.ok ? okText : t(r.error || 'That did not work.'), !r.ok); return r }
  const title = el('h4', { text: t('Working on a project?') })
  if (!tempoProjects) {
    return el('div', { class: 'timerbox' }, title, el('p', { class: 'note', text: t('Tell Work Mate what you are working on and it starts Tempo\'s timer for you. Needs a recent Tempo with AI changes turned on.') }),
      el('button', { type: 'button', text: t('Choose a project'), onclick: async () => { say(t('Asking Tempo…')); const r = await call('app', 'tempo', 'projects'); if (r.ok) { tempoProjects = r.projects; say(r.projects.length ? t('Pick a project, then press Start.') : t('Tempo has no projects yet.')); drawConnect() } else say(t(r.error || 'That did not work.'), true) } }))
  }
  const label = p => (p.client ? `${p.name} · ${p.client}` : p.name)
  const pick = el('select', { 'aria-label': t('Project'), onchange: event => { tempoPick = event.target.value } }, el('option', { value: '', text: t('Pick a project…') }), ...tempoProjects.map(p => el('option', { value: p.id, selected: p.id === tempoPick, text: label(p) })))
  const task = el('input', { type: 'text', maxlength: 200, 'aria-label': t('What are you doing? (optional)'), placeholder: t('What are you doing? (optional)'), value: tempoTask, oninput: event => { tempoTask = event.target.value } })
  const start = el('button', { type: 'button', text: t('Start timer'), onclick: async () => { const p = tempoProjects.find(x => x.id === tempoPick); if (!p) return say(t('Pick a project first.'), true); await run('start', { id: p.id, name: p.name, task: tempoTask }, t('Timer started in Tempo.')) } })
  const stop = el('button', { type: 'button', text: t('Stop timer'), onclick: () => run('stop', {}, t('Timer stopped and saved in Tempo.')) })
  return el('div', { class: 'timerbox' }, title, el('label', { class: 'field' }, el('span', { text: t('Project') }), pick), el('label', { class: 'field' }, el('span', { text: t('What are you doing? (optional)') }), task), el('div', { class: 'row' }, start, stop))
}
// Ready-made personalities: the name is translated, the sentence goes to the AI in English.
const T = text => text // marks a text for translation; shown through t() where it is drawn
const PERSONALITIES = [
  { id: 'cheerful', name: T('Cheerful'), prompt: 'cheerful and encouraging, with a little sparkle' },
  { id: 'calm', name: T('Calm'), prompt: 'calm, steady and reassuring' },
  { id: 'sarcastic', name: T('Sarcastic'), prompt: 'dry and sarcastic, but never unkind' },
  { id: 'pirate', name: T('Pirate'), prompt: 'a friendly pirate who talks in pirate speak' },
  { id: 'coach', name: T('Coach'), prompt: 'a motivating coach who keeps the person on track' },
  { id: 'gentle', name: T('Gentle'), prompt: 'soft-spoken, gentle and kind' },
  { id: 'playful', name: T('Playful'), prompt: 'playful and teasing, full of jokes' },
  { id: 'scholar', name: T('Scholar'), prompt: 'a thoughtful scholar who explains things precisely' },
]
function drawConnect() {
  if (editing) return // do not redraw over a field being typed in
  const c = state.connectors
  $('encryption').hidden = c.encryption
  const flag = (id, label, key) => el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: c.config[key], onchange: event => call('setFlags', { [key]: event.target.checked }) }), el('span', { text: label }))
  $('connectors').replaceChildren(providerCard('chat'), flag('lines', t('Let the AI word my reminders and cheers'), 'aiLines'),
    el('label', { class: 'field' }, el('span', { text: t('Personality preset') }), el('select', { id: 'personality-preset', onchange: async event => { const p = PERSONALITIES.find(x => x.id === event.target.value); if (!p) return; $('personality').value = p.prompt; await call('setFlags', { personality: p.prompt }); say(t('Saved.')) } },
      el('option', { value: '', text: t('Custom') }), ...PERSONALITIES.map(p => el('option', { value: p.id, text: t(p.name), selected: p.prompt === c.config.personality })))),
    el('label', { class: 'field' }, el('span', { text: t('Personality (optional)') }), el('input', { id: 'personality', type: 'text', maxlength: 200, value: c.config.personality ?? '', placeholder: t('For example: calm, dry humour'), onchange: async event => { await call('setFlags', { personality: event.target.value }); say(t('Saved.')) } })),
    providerCard('speech'), flag('voice', t('Speak with the AI voice (turn on Speak aloud in Settings too)'), 'aiVoice'),
    el('p', { class: 'note', text: t('Privacy: only the short sentence being spoken, or your question, is sent to the service you choose. Window titles, keystrokes and screen contents are never read or sent. Nothing is sent unless you connect a service.') }))
  const apps = $('apps')
  apps.replaceChildren(...(state.apps ?? []).map(app => el('div', { class: 'card' }, el('h3', { text: app.name }), el('p', { class: 'note', text: t(app.note) }),
    ...(app.actions ?? []).map(a => el('button', { type: 'button', text: t(a.label), onclick: async event => { const b = event.currentTarget; if (a.id === 'get') { b.disabled = true; say(t('Downloading…')) } const r = await call('app', app.id, a.id); b.disabled = false; say(r.ok ? (r.file ? t('Saved {name} to your Downloads folder. Open it to install.', { name: r.name }) : typeof r.text === 'number' ? t('Tempo tracked {n} min today.', { n: r.text }) : t('Done.')) : t(r.error || 'That did not work.'), !r.ok) } })), ...(app.track ? [trackBox()] : []))))
}
$('page-connect').addEventListener('focusin', event => { editing = event.target.matches('input, select') })
$('page-connect').addEventListener('focusout', () => { editing = false })
$('ask-form').addEventListener('submit', async event => {
  event.preventDefault(); $('answer').textContent = t('Thinking…'); $('agent-confirm').hidden = true
  showReply(await call('ask', $('ask').value, $('ask-mode').value))
})
// The helper either answers, or stops with one step it wants to take and waits for Approve or Cancel (nothing runs before that).
function showReply(r) {
  const confirmBox = $('agent-confirm')
  confirmBox.hidden = !(r.ok && r.confirm)
  if (r.ok && r.confirm) {
    $('agent-step').textContent = r.confirm.text
    $('answer').textContent = t('Waiting for your OK.')
    $('agent-cancel').focus() // a stray Enter must never approve a step
    return
  }
  const done = r.ok && r.actions?.length ? '\n' + t('Done:') + ' ' + r.actions.join('; ') : ''
  $('answer').textContent = r.ok ? r.text + done : t(r.error || 'No answer.')
  if (r.ok && r.text) call('sayIt', r.text, r.mood)
}
$('new-chat').addEventListener('click', async () => { await call('clearChat'); $('answer').textContent = t('Started a new chat.'); $('ask').focus() })

// Drop a text file onto the question box: its words are added under a header. Text-like files only, read here in the panel.
const ASK_LIMIT = 12000, FILE_LIMIT = 1000000
const TEXT_FILE = /\.(txt|md|markdown|csv|tsv|json|log|xml|html?|css|ya?ml|toml|ini|cfg|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|c|h|cpp|cs|php|sh|ps1|bat|sql)$/i
async function addFile(file) {
  const box = $('ask'), note = $('answer')
  if (!TEXT_FILE.test(file.name)) { note.textContent = t('That file type is not supported. Use a text, Markdown, CSV, JSON or code file.'); return }
  if (file.size > FILE_LIMIT) { note.textContent = t('That file is too large (limit 1 MB).'); return }
  const body = await file.text()
  if (body.includes('\u0000')) { note.textContent = t('That file type is not supported. Use a text, Markdown, CSV, JSON or code file.'); return }
  const head = (box.value ? box.value + '\n\n' : '') + `--- ${file.name} ---\n`
  const room = Math.max(0, ASK_LIMIT - head.length)
  box.value = head + body.slice(0, room)
  note.textContent = body.length > room ? t('File added: {name}. It was cut to fit.', { name: file.name }) : t('File added: {name}', { name: file.name })
}
for (const type of ['dragover', 'dragenter']) $('ask').addEventListener(type, event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' })
$('ask').addEventListener('drop', async event => {
  event.preventDefault()
  const file = event.dataTransfer?.files?.[0]
  if (file) await addFile(file).catch(() => { $('answer').textContent = t('That file could not be read.') })
})
for (const [id, approve] of [['agent-approve', true], ['agent-cancel', false]]) {
  $(id).addEventListener('click', async () => {
    $('agent-confirm').hidden = true; $('answer').textContent = t('Thinking…')
    $('ask').focus() // the pressed button is about to disappear: keep keyboard focus on the page
    showReply(await call('agentDecide', approve))
  })
}

// ---- Settings
function drawSettings() {
  const box = $('settings')
  if (box.contains(document.activeElement)) return
  const m = state.mate, x = state.extras
  const toggle = (label, checked, onchange) => el('label', { class: 'check' }, el('input', { type: 'checkbox', checked, onchange: event => onchange(event.target.checked) }), el('span', { text: label }))
  const choice = (label, values, value, onchange, offLabel = t('Off')) => el('label', { class: 'field' }, el('span', { text: label }),
    el('select', { onchange: event => onchange(Number(event.target.value)) }, ...values.map(v => el('option', { value: v, selected: v === value, text: v ? minutes(v) : offLabel }))))
  box.replaceChildren(
    el('div', { class: 'card' }, el('h3', { text: t('Work Mate') }),
      toggle(t('Work Mate is on'), m.on, on => call('setWorkMate', { on })),
      choice(t('Idle check-in'), state.mateChoices.idle, m.idle, idle => call('setWorkMate', { idle })),
      choice(t('Break reminder'), state.mateChoices.breaks, m.breaks, breaks => call('setWorkMate', { breaks })),
      toggle(t('Speak aloud'), m.voice, voice => call('setWorkMate', { voice })),
      toggle(t('Do not disturb (no chimes, no comments)'), m.dnd, dnd => call('setWorkMate', { dnd }))),
    el('div', { class: 'card' }, el('h3', { text: t('Gentle nudges') }),
      choice(t('Drink some water'), state.nudgeChoices.water, x.nudges.water, water => call('setExtras', { nudges: { water } })),
      choice(t('Stand up and stretch'), state.nudgeChoices.stand, x.nudges.stand, stand => call('setExtras', { nudges: { stand } })),
      choice(t('Rest your eyes (20-20-20)'), state.nudgeChoices.eyes, x.nudges.eyes, eyes => call('setExtras', { nudges: { eyes } }))),
    el('div', { class: 'card' }, el('h3', { text: t('Goals and meetings') }),
      choice(t('Weekly focus goal'), state.weekGoals, x.weekGoal, weekGoal => call('setExtras', { weekGoal })),
      choice(t('Warn before a meeting'), state.warnChoices, x.meetingWarn, meetingWarn => call('setExtras', { meetingWarn })),
      toggle(t('Stay quiet during a calendar meeting'), x.meetingQuiet, meetingQuiet => call('setExtras', { meetingQuiet })),
      el('label', { class: 'field' }, el('span', { text: t('Private calendar address (ICS link)') }),
        el('input', { id: 'calendar-url', type: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://…' })),
      el('div', { class: 'row' },
        el('button', { type: 'button', text: t('Save address'), onclick: async () => { const r = await call('saveCalendar', $('calendar-url').value); $('calendar-url').value = ''; say(r.ok ? t('Calendar saved. {n} meetings in the next 24 hours.', { n: r.count ?? 0 }) : t(r.error || 'Something went wrong.'), !r.ok) } }),
        el('button', { type: 'button', text: t('Remove address'), disabled: !state.calendar.saved, onclick: () => call('removeCalendar').then(() => say(t('Calendar removed.'))) })),
      el('p', { class: 'note', text: state.calendar.saved ? t('A calendar is saved (hidden). Meeting titles stay on this computer and are never sent to an AI service.') : t('Optional. In Google Calendar or Outlook, copy the secret address in iCal format. It is stored encrypted and never shown again.') })),
    el('div', { class: 'card' }, el('h3', { text: t('Moods') }),
      toggle(t('Greet me by time of day'), x.mood, mood => call('setExtras', { mood })),
      toggle(t('Ask for my goal in the morning'), x.goalAsk, goalAsk => call('setExtras', { goalAsk })),
      toggle(t('Sum up my day in the evening'), x.recap, recap => call('setExtras', { recap }))),
    el('div', { class: 'card' }, el('h3', { text: t('Look and sound') }),
      el('label', { class: 'field' }, el('span', { text: t('Bubble style') }),
        el('select', { onchange: event => call('setExtras', { theme: event.target.value }) },
          ...state.themes.map(v => el('option', { value: v, selected: v === x.theme, text: THEME_NAMES[v]() })))),
      el('label', { class: 'field' }, el('span', { text: t('Bubble text size') }),
        el('select', { onchange: event => call('setExtras', { textSize: event.target.value }) },
          ...state.textSizes.map(v => el('option', { value: v, selected: v === x.textSize, text: TEXT_NAMES[v]() })))),
      toggle(t('Play a chime for good news'), x.chime, chime => call('setExtras', { chime })),
      el('label', { class: 'field' }, el('span', { text: t('Chime volume') }),
        el('select', { onchange: event => call('setExtras', { chimeVolume: Number(event.target.value) }) },
          ...state.volumes.map(v => el('option', { value: v, selected: v === x.chimeVolume, text: v + '%' }))))),
    el('div', { class: 'card' }, el('h3', { text: t('Your data') }),
      toggle(t('Allow matelite:// links'), x.links, links => call('setExtras', { links })),
      el('p', { class: 'note', text: t('Other programs can then start or stop a focus session, for example matelite://focus/start?minutes=25.') }),
      el('div', { class: 'row' },
        el('button', { type: 'button', text: t('Export settings…'), onclick: () => fileCall('exportSettings') }),
        el('button', { type: 'button', text: t('Import settings…'), onclick: () => fileCall('importSettings') }),
        el('button', { type: 'button', text: t('Export focus days (CSV)…'), onclick: () => fileCall('exportCsv') }))))
}
const TEXT_NAMES = { normal: () => t('Normal'), large: () => t('Large'), xlarge: () => t('Extra large') }
const THEME_NAMES = { night: () => t('Night'), sunset: () => t('Sunset'), paper: () => t('Paper'), contrast: () => t('High contrast') }
async function fileCall(name) {
  const r = await call(name)
  if (r.ok) say(name === 'importSettings' ? t('Settings imported.') : t('Saved to {path}', { path: r.path }))
  else if (r.error !== 'Nothing was saved.' && r.error !== 'Nothing was opened.') say(t(r.error || 'Something went wrong.'), true)
}

// First visit: three short tips, shown once.
function drawTour() {
  const box = $('tour')
  const show = !state.extras.tourDone
  box.hidden = !show
  if (!show || box.childElementCount) return
  box.append(el('h3', { text: t('Welcome to Work Mate') }),
    el('ul', {}, el('li', { text: t('Start a focus session here; Work Mate stays quiet until it ends.') }),
      el('li', { text: t('Add tasks and one goal for today on the To-do tab.') }),
      el('li', { text: t('Connect an AI service on the Connect tab for livelier lines and voices (optional).') })),
    el('button', { type: 'button', text: t('Got it'), onclick: () => { box.replaceChildren(); call('setExtras', { tourDone: true }) } }))
}

function draw() {
  $('level').textContent = t('Level {level}: {name}', { level: state.work.level, name: t(state.work.levelName) }) + ' · ' + t('{n} points', { n: state.work.xp })
  drawTimer(); drawTour()
  if (tab === 'todo') drawTodo()
  if (tab === 'stats') drawStats()
  if (tab === 'connect') drawConnect()
  if (tab === 'settings') drawSettings()
}

const first = await window.panel.call('state')
state = first?.state
// Opening on the to-do tab (or being asked for it from the tray) puts the cursor in the new-task box, ready to type.
const showTab = name => { pick(name || 'timer'); if (tab === 'todo') $('task').focus() }
showTab(location.hash.slice(1))
window.panel.onTab?.(showTab)
// Once a second: the timer moves on every tick; the rest of the page is only redrawn when something in it changed.
let shown = ''
setInterval(async () => {
  if (document.hidden) return
  const r = await window.panel.call('state')
  if (!r?.state) return
  state = r.state
  const key = JSON.stringify({ ...state, focus: null, mate: null, today: null })
  if (key !== shown) { shown = key; draw() } else drawTimer()
}, 1000)
