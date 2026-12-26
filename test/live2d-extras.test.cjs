const test = require('node:test')
const assert = require('node:assert/strict')

const extras = () => import('../src/live2d-extras.mjs')
const bare = () => ({ Version: 3, FileReferences: { Moc: 'm.moc3', Textures: ['t.png'] }, Groups: [] })

test('a model that lists nothing gets the loose files, and the original is left alone', async () => {
  const { addLooseFiles } = await extras()
  const original = bare()
  const out = addLooseFiles(original, { expressions: ['smile.exp3.json', 'sad.exp3.json'], motions: ['wave.motion3.json'] })
  assert.deepEqual(out.settings.FileReferences.Expressions, [
    { Name: 'smile', File: 'smile.exp3.json' },
    { Name: 'sad', File: 'sad.exp3.json' },
  ])
  assert.deepEqual(out.settings.FileReferences.Motions, { wave: [{ File: 'wave.motion3.json' }] })
  assert.deepEqual(out.added, { expressions: 2, motions: 1 })
  assert.deepEqual(out.labels, { wave: 'wave' })
  assert.equal(out.idle, '')
  assert.deepEqual(original, bare(), 'the input is not changed')
  assert.equal(out.settings.FileReferences.Moc, 'm.moc3', 'the rest of the model file is kept')
})

test('a model that lists its own expressions or motions keeps them', async () => {
  const { addLooseFiles } = await extras()
  const own = bare()
  own.FileReferences.Expressions = [{ Name: 'own', File: 'own.exp3.json' }]
  own.FileReferences.Motions = { Idle: [{ File: 'own.motion3.json' }] }
  const out = addLooseFiles(own, { expressions: ['loose.exp3.json'], motions: ['loose.motion3.json'] })
  assert.deepEqual(out.settings.FileReferences.Expressions, [{ Name: 'own', File: 'own.exp3.json' }])
  assert.deepEqual(out.settings.FileReferences.Motions, { Idle: [{ File: 'own.motion3.json' }] })
  assert.deepEqual(out.added, { expressions: 0, motions: 0 })
  // One kind listed, the other not: each kind is decided on its own.
  const half = bare()
  half.FileReferences.Expressions = [{ Name: 'own', File: 'own.exp3.json' }]
  const mixed = addLooseFiles(half, { expressions: ['loose.exp3.json'], motions: ['loose.motion3.json'] })
  assert.equal(mixed.settings.FileReferences.Expressions.length, 1)
  assert.deepEqual(Object.keys(mixed.settings.FileReferences.Motions), ['loose'])
  // Empty lists count as not listed.
  const empty = bare()
  empty.FileReferences.Expressions = []
  empty.FileReferences.Motions = {}
  const filled = addLooseFiles(empty, { expressions: ['a.exp3.json'], motions: ['b.motion3.json'] })
  assert.equal(filled.added.expressions + filled.added.motions, 2)
})

test('the VTube file names expressions, sets their order and picks the idle motion', async () => {
  const { addLooseFiles } = await extras()
  const vtube = {
    FileReferences: { IdleAnimation: 'breathe.motion3.json' },
    Hotkeys: [
      { Name: 'Big smile', Action: 'ToggleExpression', File: 'smile.exp3.json' },
      { Name: 'Tears', Action: 'ToggleExpression', File: 'cry.exp3.json' },
      { Name: 'Wave hello', Action: 'TriggerAnimation', File: 'wave.motion3.json' },
      { Name: 'Clear', Action: 'RemoveAllExpressions' },
    ],
  }
  const out = addLooseFiles(bare(), {
    expressions: ['angry.exp3.json', 'cry.exp3.json', 'smile.exp3.json'],
    motions: ['breathe.motion3.json', 'wave.motion3.json', 'spin.motion3.json'],
  }, vtube)
  assert.deepEqual(out.settings.FileReferences.Expressions.map(e => e.Name), ['Big smile', 'Tears', 'angry'], 'hotkey order first, then the rest')
  assert.deepEqual(Object.keys(out.settings.FileReferences.Motions).sort(), ['Idle', 'Wave hello', 'spin'])
  assert.deepEqual(out.settings.FileReferences.Motions.Idle, [{ File: 'breathe.motion3.json' }])
  assert.equal(out.idle, 'breathe (idle)')
  assert.equal(out.labels.Idle, 'breathe (idle)')
  assert.equal(out.labels['Wave hello'], 'Wave hello')
})

test('a ChangeIdleAnimation hotkey sets the idle motion when the references do not', async () => {
  const { addLooseFiles } = await extras()
  const vtube = { Hotkeys: [{ Name: 'Rest', Action: 'ChangeIdleAnimation', File: 'sway.motion3.json' }] }
  const out = addLooseFiles(bare(), { expressions: [], motions: ['sway.motion3.json', 'x.motion3.json'] }, vtube)
  assert.deepEqual(out.settings.FileReferences.Motions.Idle, [{ File: 'sway.motion3.json' }])
  assert.equal(out.idle, 'Rest (idle)')
  // The references win over a hotkey.
  const both = addLooseFiles(bare(), { motions: ['sway.motion3.json', 'x.motion3.json'] }, { ...vtube, FileReferences: { IdleAnimation: 'x.motion3.json' } })
  assert.deepEqual(both.settings.FileReferences.Motions.Idle, [{ File: 'x.motion3.json' }])
})

test('a file called idle is the idle motion when the VTube file names none', async () => {
  const { addLooseFiles } = await extras()
  const out = addLooseFiles(bare(), { motions: ['dance.motion3.json', 'motions/Idle.motion3.json'] })
  assert.deepEqual(out.settings.FileReferences.Motions.Idle, [{ File: 'motions/Idle.motion3.json' }])
  assert.equal(out.idle, 'Idle (idle)')
  // A VTube idle choice beats a file that is merely called idle, and that file is then an ordinary motion.
  const named = addLooseFiles(bare(), { motions: ['dance.motion3.json', 'idle.motion3.json'] }, { FileReferences: { IdleAnimation: 'dance.motion3.json' } })
  assert.deepEqual(named.settings.FileReferences.Motions.Idle, [{ File: 'dance.motion3.json' }])
  assert.ok(named.settings.FileReferences.Motions['idle 2'], 'the second "idle" keeps a different name')
})

test('a motion that is not the idle one never takes the name Idle', async () => {
  const { addLooseFiles } = await extras()
  const vtube = { Hotkeys: [{ Name: 'Idle', Action: 'TriggerAnimation', File: 'wave.motion3.json' }] }
  const out = addLooseFiles(bare(), { motions: ['wave.motion3.json'] }, vtube)
  assert.deepEqual(Object.keys(out.settings.FileReferences.Motions), ['Idle 2'])
  assert.equal(out.idle, '', 'it is no idle motion, so the model does not loop it')
})

test('names are made unique, "Neutral" stays free and odd names are kept safe', async () => {
  const { addLooseFiles } = await extras()
  const out = addLooseFiles(bare(), {
    expressions: ['a/smile.exp3.json', 'b/smile.exp3.json', 'neutral.exp3.json', '__proto__.exp3.json'],
    motions: ['__proto__.motion3.json', 'm/__proto__.motion3.json'],
  })
  assert.deepEqual(out.settings.FileReferences.Expressions.map(e => e.Name), ['smile', 'smile 2', 'neutral 2', '__proto__'])
  const groups = Object.keys(out.settings.FileReferences.Motions)
  assert.deepEqual(groups, ['__proto__ 2', '__proto__ 3'])
  assert.equal(Object.getPrototypeOf(out.settings.FileReferences.Motions), Object.prototype)
})

test('paths are encoded one piece at a time so a "#", "?" or "%" still reaches the file', async () => {
  const { addLooseFiles, encodePath } = await extras()
  assert.equal(encodePath('a b/c#d?e%f/浴帘.exp3.json'), 'a%20b/c%23d%3Fe%25f/%E6%B5%B4%E5%B8%98.exp3.json')
  const out = addLooseFiles(bare(), { expressions: ['sub dir/#1.exp3.json'] })
  assert.deepEqual(out.settings.FileReferences.Expressions, [{ Name: '#1', File: 'sub%20dir/%231.exp3.json' }])
})

test('long lists are cut to the limit and long names are shortened', async () => {
  const { addLooseFiles, MAX_ITEMS } = await extras()
  const many = Array.from({ length: 250 }, (_value, i) => `e${i}.exp3.json`)
  const out = addLooseFiles(bare(), { expressions: many, motions: many.map(file => file.replace('exp3', 'motion3')) })
  assert.equal(out.settings.FileReferences.Expressions.length, MAX_ITEMS)
  assert.equal(Object.keys(out.settings.FileReferences.Motions).length, MAX_ITEMS)
  const long = addLooseFiles(bare(), { expressions: ['x'.repeat(300) + '.exp3.json'] })
  assert.equal(long.settings.FileReferences.Expressions[0].Name.length, 80)
})

test('empty or odd input gives back the model file unchanged', async () => {
  const { addLooseFiles, readVTube } = await extras()
  const same = addLooseFiles(bare(), {}, null)
  assert.deepEqual(same.settings, bare())
  assert.deepEqual(same.added, { expressions: 0, motions: 0 })
  assert.deepEqual(addLooseFiles(undefined, undefined, undefined).settings, { FileReferences: {} })
  assert.deepEqual(readVTube('nope').order, [])
  assert.deepEqual(readVTube({ Hotkeys: 'not a list', FileReferences: { IdleAnimation: 7 } }).idle, '')
  assert.deepEqual(readVTube({ Hotkeys: [null, 5, { Action: 'ToggleExpression' }] }).order, [])
})

test('requiredFiles lists the moc3 and textures a model cannot do without', async () => {
  const { requiredFiles } = await extras()
  assert.deepEqual(requiredFiles({ FileReferences: { Moc: 'a.moc3', Textures: ['t/0.png', 5], Physics: 'p.json' } }), ['a.moc3', 't/0.png'])
  assert.deepEqual(requiredFiles(null), [])
})
