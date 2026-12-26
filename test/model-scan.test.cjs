const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, symlinkSync } = require('node:fs')
const { join, relative } = require('node:path')
const { tmpdir } = require('node:os')
const { scanForModels, kindOf, modelLabel, isArchive, describeAdd, describeProgress, reasonText, sizeText, LIMITS } = require('../src/model-scan.cjs')

const sandbox = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mate-scan-')))
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}
const touch = (file, text = 'x') => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
  return file
}
const rel = (root, found) => found.models.map(model => relative(root, model.path).replaceAll('\\', '/'))

test('scanForModels counts zip, rar and 7z files at any depth without opening them', async () => {
  const { root, cleanup } = sandbox()
  try {
    touch(join(root, 'a.vrm'))
    touch(join(root, 'top.ZIP'))
    touch(join(root, 'Live2D', 'pack.rar'))
    touch(join(root, 'Live2D', 'deep', 'er', 'more.7z'))
    touch(join(root, 'notes.zip.txt'))
    touch(join(root, 'node_modules', 'skipped.zip'))
    const found = await scanForModels(root)
    assert.deepEqual(rel(root, found), ['a.vrm'])
    assert.equal(found.archives, 3)
  } finally {
    cleanup()
  }
})

test('scanForModels reports no archives when a folder has none', async () => {
  const { root, cleanup } = sandbox()
  try {
    touch(join(root, 'a.vrm'))
    assert.equal((await scanForModels(root)).archives, 0)
  } finally {
    cleanup()
  }
})

test('scanForModels finds VRM, GLB, glTF and Live2D files at any depth, in name order', async () => {
  const { root, cleanup } = sandbox()
  try {
    touch(join(root, 'b.vrm'))
    touch(join(root, 'A.GLB'))
    touch(join(root, 'Live2D', 'Hiyori', 'Hiyori.model3.json'))
    touch(join(root, 'Live2D', 'Hiyori', 'textures', 'texture_00.png'))
    touch(join(root, 'Live2D', 'Hiyori', 'motions', 'idle.motion3.json'))
    touch(join(root, 'Live2D', 'Hiyori', 'Hiyori.physics3.json'))
    touch(join(root, 'Live2D', 'Hiyori', 'Hiyori.moc3'))
    touch(join(root, 'avatars', 'deep', 'er', 'scene.gltf'))
    touch(join(root, 'avatars', 'deep', 'er', 'scene.bin'))
    touch(join(root, 'readme.txt'))
    touch(join(root, 'config.json'))
    const found = await scanForModels(root)
    assert.deepEqual(rel(root, found), ['A.GLB', 'b.vrm', 'avatars/deep/er/scene.gltf', 'Live2D/Hiyori/Hiyori.model3.json'])
    assert.deepEqual(found.models.map(model => model.kind), ['gltf', 'vrm', 'gltf', 'live2d'])
    assert.equal(found.root, root)
    assert.equal(found.stopped, null)
    assert.equal(found.tooDeep, 0)
  } finally {
    cleanup()
  }
})

test('scanForModels lists the files of a folder before the models in its subfolders, and sorts numbers naturally', async () => {
  const { root, cleanup } = sandbox()
  try {
    touch(join(root, 'sub', 'a.vrm'))
    touch(join(root, 'm10.vrm'))
    touch(join(root, 'm2.vrm'))
    const found = await scanForModels(root)
    assert.deepEqual(rel(root, found), ['m2.vrm', 'm10.vrm', 'sub/a.vrm'])
  } finally {
    cleanup()
  }
})

test('scanForModels skips folders that never hold a model to keep', async () => {
  const { root, cleanup } = sandbox()
  try {
    touch(join(root, 'node_modules', 'pkg', 'x.vrm'))
    touch(join(root, '.git', 'x.vrm'))
    touch(join(root, '$RECYCLE.BIN', 'x.vrm'))
    touch(join(root, '__MACOSX', 'x.vrm'))
    touch(join(root, 'keep', 'y.vrm'))
    assert.deepEqual(rel(root, await scanForModels(root)), ['keep/y.vrm'])
  } finally {
    cleanup()
  }
})

test('scanForModels stops at the depth limit and says how many folders it left unread', async () => {
  const { root, cleanup } = sandbox()
  try {
    touch(join(root, 'one.vrm'))
    touch(join(root, 'a', 'two.vrm'))
    touch(join(root, 'a', 'b', 'three.vrm'))
    touch(join(root, 'a', 'b', 'c', 'four.vrm'))
    touch(join(root, 'x', 'y', 'z', 'five.vrm'))
    const found = await scanForModels(root, { maxDepth: 2 })
    assert.deepEqual(rel(root, found), ['one.vrm', 'a/two.vrm', 'a/b/three.vrm'])
    assert.equal(found.tooDeep, 2) // a/b/c and x/y/z
    assert.equal((await scanForModels(root, { maxDepth: 3 })).tooDeep, 0)
  } finally {
    cleanup()
  }
})

test('scanForModels stops after the entry limit and reports it', async () => {
  const { root, cleanup } = sandbox()
  try {
    for (let index = 0; index < 30; index++) touch(join(root, 'f' + String(index).padStart(2, '0') + '.txt'))
    touch(join(root, 'zz.vrm'))
    const found = await scanForModels(root, { maxEntries: 10 })
    assert.equal(found.stopped, 'entries')
    assert.deepEqual(found.models, [])
  } finally {
    cleanup()
  }
})

test('scanForModels stops at the model limit, keeps what it has and reports it', async () => {
  const { root, cleanup } = sandbox()
  try {
    for (let index = 0; index < 8; index++) touch(join(root, 'm' + index + '.vrm'))
    const found = await scanForModels(root, { maxModels: 5 })
    assert.equal(found.stopped, 'models')
    assert.equal(found.models.length, 5)
    const all = await scanForModels(root, { maxModels: 8 })
    assert.equal(all.stopped, null)
    assert.equal(all.models.length, 8)
  } finally {
    cleanup()
  }
})

test('scanForModels does not follow a symbolic link, so a link cannot lead it out of the folder or round in a circle', async t => {
  const { root, cleanup } = sandbox()
  try {
    const outside = sandbox()
    try {
      touch(join(outside.root, 'secret.vrm'))
      touch(join(root, 'own.vrm'))
      try {
        symlinkSync(outside.root, join(root, 'link'), 'junction')
        symlinkSync(root, join(root, 'loop'), 'junction')
      } catch (error) {
        t.skip('cannot create links here: ' + error.code)
        return
      }
      assert.deepEqual(rel(root, await scanForModels(root)), ['own.vrm'])
    } finally {
      outside.cleanup()
    }
  } finally {
    cleanup()
  }
})

test('scanForModels resolves the folder it was given, and rejects one that does not exist', async () => {
  const { root, cleanup } = sandbox()
  try {
    touch(join(root, 'a.vrm'))
    const found = await scanForModels(join(root, '.', 'sub', '..'))
    assert.equal(found.root, root)
    assert.equal(found.models.length, 1)
    await assert.rejects(scanForModels(join(root, 'no-such-folder')), { code: 'ENOENT' })
  } finally {
    cleanup()
  }
})

test('scanForModels given a file finds nothing and counts it as unreadable', async () => {
  const { root, cleanup } = sandbox()
  try {
    const file = touch(join(root, 'a.vrm'))
    const found = await scanForModels(file)
    assert.deepEqual(found.models, [])
    assert.equal(found.unreadable, 1)
  } finally {
    cleanup()
  }
})

test('kindOf names the kind of a model or media file from its ending, ignoring case', () => {
  assert.equal(kindOf('C:\\x\\Hiyori.MODEL3.JSON'), 'live2d')
  assert.equal(kindOf('a/b.vrm'), 'vrm')
  assert.equal(kindOf('a/b.VRM'), 'vrm')
  assert.equal(kindOf('a/b.glb'), 'gltf')
  assert.equal(kindOf('a/b.FBX'), 'basic3d')
  assert.equal(kindOf('a/b.obj'), 'basic3d')
  assert.equal(kindOf('a/b.dae'), 'basic3d')
  assert.equal(kindOf('a/b.gltf'), 'gltf')
  assert.equal(kindOf('a/b.webm'), 'video')
  assert.equal(kindOf('a/b.MP4'), 'video')
  assert.equal(kindOf('a/b.png'), 'image')
  assert.equal(kindOf('a/b.model3.json.txt'), 'image')
})

test('modelLabel is the file name without its ending, or the folder for a Live2D file called model', () => {
  assert.equal(modelLabel('C:\\a\\Marin bunny.vrm'), 'Marin bunny')
  assert.equal(modelLabel('/a/scene.gltf'), 'scene')
  assert.equal(modelLabel('/a/b/Hiyori.model3.json'), 'Hiyori')
  assert.equal(modelLabel('/a/Hiyori Pro/model.model3.json'), 'Hiyori Pro')
  assert.equal(modelLabel('/a/Hiyori Pro/.model3.json'), 'Hiyori Pro')
  assert.equal(modelLabel('/a/avatar.v2.vrm'), 'avatar.v2')
  assert.equal(modelLabel('/a/pic.png'), 'pic')
})

test('isArchive spots zip, rar and 7z files', () => {
  assert.equal(isArchive('a/b.ZIP'), true)
  assert.equal(isArchive('a/b.rar'), true)
  assert.equal(isArchive('a/b.7z'), true)
  assert.equal(isArchive('a/b.vrm'), false)
  assert.equal(isArchive('a/zip'), false)
})

test('describeAdd tells the person what happened in plain words', () => {
  assert.equal(describeAdd({ found: 3, added: 3 }), 'Added 3 models.')
  assert.equal(describeAdd({ found: 1, added: 1 }), 'Added 1 model.')
  assert.equal(describeAdd({ found: 5, added: 2 }), 'Added 2 models (3 already there).')
  assert.equal(describeAdd({ found: 2, added: 0 }), 'All 2 models were already in the gallery.')
  assert.equal(describeAdd({ found: 1, added: 0 }), 'All 1 model was already in the gallery.')
  assert.equal(describeAdd({ found: 0, added: 0 }), 'No models found in that folder.')
  assert.equal(describeAdd({ found: 0, added: 0, folders: 3 }), 'No models found in these folders.')
  assert.equal(describeAdd({ found: 0, added: 0, folders: 0 }), 'No models found.', 'only files were given: there is no folder to name')
})

test('describeAdd says when models did not fit, with no "0 already there"', () => {
  const text = describeAdd({ found: 5, added: 3, skipped: 2, capacity: 1000 })
  assert.match(text, /^Added 3 models\. 2 models did not fit; the gallery holds 1,000\. Remove some, then add the folder again\.$/)
  assert.doesNotMatch(text, /already there/)
  assert.match(describeAdd({ found: 4, added: 0, skipped: 4, capacity: 200 }), /^4 models did not fit; the gallery holds 200\./)
})

test('describeAdd explains every limit that cut a scan short', () => {
  assert.match(describeAdd({ found: 1, added: 1, stopped: 'models' }), new RegExp('Stopped after ' + LIMITS.maxModels.toLocaleString('en-US') + ' models'))
  assert.match(describeAdd({ found: 1, added: 1, stopped: 'entries' }), /Stopped looking after 200,000 files; choose a smaller folder\./)
  assert.match(describeAdd({ found: 1, added: 1, tooDeep: 2 }), /nested deeper than 10 levels were skipped/)
  assert.match(describeAdd({ found: 1, added: 1, archives: 2 }), /2 archives were left out: 7z files and archives inside archives are not unpacked\. Extract them, then add what they hold\./)
})

test('describeAdd mentions an archive on its own when there is nothing else', () => {
  assert.equal(describeAdd({ found: 0, added: 0, archives: 1 }), 'No models found. 1 archive was left out: 7z files and archives inside archives are not unpacked. Extract it, then add what it holds.')
})

test('describeAdd reports archives that were unpacked, in plain words and in order', () => {
  const unpacked = [{ name: 'a.zip', files: 10, bytes: 5 * 1024 * 1024, models: 2, reused: false }, { name: 'b.rar', files: 4, bytes: 1024 * 1024, models: 1, reused: false }]
  assert.equal(describeAdd({ found: 3, added: 3, folders: 0, unpacked }), 'Added 3 models. Unpacked 2 archives (6 MB on disk).')
  assert.equal(describeAdd({ found: 2, added: 2, folders: 0, unpacked: [unpacked[0]] }), 'Added 2 models. Unpacked 1 archive (5 MB on disk).')
  const reused = [{ ...unpacked[0], reused: true }]
  assert.equal(describeAdd({ found: 2, added: 0, folders: 0, unpacked: reused }), 'All 2 models were already in the gallery.', 'a copy made earlier is not announced again')
  assert.equal(describeAdd({ found: 0, added: 0, folders: 0, unpacked: [unpacked[0]] }), 'No models found in the unpacked archive. Unpacked 1 archive (5 MB on disk).')
  assert.equal(describeAdd({ found: 0, added: 0, folders: 0, unpacked }), 'No models found in the unpacked archives. Unpacked 2 archives (6 MB on disk).')
  assert.equal(describeAdd({ found: 0, added: 0, folders: 1, unpacked: [unpacked[0]] }), 'No models found. Unpacked 1 archive (5 MB on disk).')
})

test('describeAdd says why an archive could not be unpacked and what to do next', () => {
  assert.equal(
    describeAdd({ found: 0, added: 0, folders: 0, unpackFailures: [{ name: 'locked.zip', code: 'password', detail: '' }] }),
    'No models found. 1 archive could not be unpacked: locked.zip (password protected). Unpack it with another program, then add what it holds.',
  )
  const several = describeAdd({
    found: 1, added: 1, folders: 0,
    unpackFailures: [{ name: 'a.zip', code: 'corrupt' }, { name: 'b.rar', code: 'volume' }, { name: 'c.zip', code: 'too_many' }, { name: 'd.zip', code: 'failed' }],
  })
  assert.equal(
    several,
    'Added 1 model. 4 archives could not be unpacked: a.zip (damaged or incomplete), b.rar (part of a split archive), c.zip (holds more than 20,000 files) and 1 more. Unpack them with another program, then add what they hold.',
  )
  assert.equal(
    describeAdd({ found: 0, added: 0, folders: 0, unpackFailures: [{ name: 'big.zip', code: 'disk_full' }] }),
    'No models found. 1 archive could not be unpacked: big.zip (not enough free disk space). Free some disk space, then add it again.',
  )
  assert.equal(
    describeAdd({ found: 0, added: 0, folders: 0, unpackFailures: [{ name: 'a.zip', code: 'budget' }, { name: 'b.zip', code: 'budget' }] }),
    'No models found. 2 archives could not be unpacked: a.zip (over the 8 GB limit for one add) and b.zip (over the 8 GB limit for one add). Add them again on their own.',
  )
  assert.equal(
    describeAdd({ found: 0, added: 0, folders: 0, unpackFailures: [{ name: 'x'.repeat(60) + '.zip', code: 'empty' }] }),
    'No models found. 1 archive could not be unpacked: ' + 'x'.repeat(39) + '… (has no files in it).',
    'a long name is cut, and an empty archive needs no advice about another program',
  )
})

test('describeAdd counts files skipped inside archives', () => {
  assert.match(describeAdd({ found: 1, added: 1, folders: 0, skippedFiles: 1 }), /1 file inside archives was skipped \(unsafe or repeated names, or links\)\.$/)
  assert.match(describeAdd({ found: 1, added: 1, folders: 0, skippedFiles: 7 }), /7 files inside archives were skipped/)
  assert.doesNotMatch(describeAdd({ found: 1, added: 1, folders: 0 }), /skipped/)
})

test('reasonText gives every failure code a short reason', () => {
  assert.equal(reasonText('password'), 'password protected')
  assert.equal(reasonText('corrupt'), 'damaged or incomplete')
  assert.equal(reasonText('unsupported'), 'compressed in a way WorkMate cannot read')
  assert.equal(reasonText('volume'), 'part of a split archive')
  assert.equal(reasonText('too_big', 'file'), 'holds a file over 512 MB')
  assert.equal(reasonText('too_big', 'memory'), 'too big to unpack')
  assert.equal(reasonText('too_big', 'total'), 'over 2 GB when unpacked')
  assert.equal(reasonText('too_many'), 'holds more than 20,000 files')
  assert.equal(reasonText('disk_full'), 'not enough free disk space')
  assert.equal(reasonText('budget'), 'over the 8 GB limit for one add')
  assert.equal(reasonText('empty'), 'has no files in it')
  assert.equal(reasonText('failed'), 'could not be read')
  assert.equal(reasonText('anything else'), 'could not be read')
})

test('describeProgress names the archive, its place in the batch and how many files are out so far', () => {
  assert.equal(describeProgress({ name: 'pack.zip', index: 1, total: 1, files: 0 }), 'Unpacking pack.zip…')
  assert.equal(describeProgress({ name: 'pack.zip', index: 2, total: 5, files: 1204 }), 'Unpacking pack.zip (2 of 5)… 1,204 files')
  assert.equal(describeProgress({ name: 'pack.zip', index: 1, total: 1, files: 1 }), 'Unpacking pack.zip… 1 file')
  assert.equal(describeProgress(), 'Unpacking archive…')
  assert.equal(describeProgress({ name: 'y'.repeat(60) + '.zip' }), 'Unpacking ' + 'y'.repeat(39) + '……')
})

test('sizeText picks KB, MB or GB', () => {
  assert.equal(sizeText(0), '1 KB')
  assert.equal(sizeText(1536), '2 KB')
  assert.equal(sizeText(5 * 1024 * 1024), '5 MB')
  assert.equal(sizeText(1024 * 1024 * 1024), '1.0 GB')
  assert.equal(sizeText(2.5 * 1024 * 1024 * 1024), '2.5 GB')
})

test('describeAdd says plainly when the person cancelled, without calling it a failure', () => {
  assert.equal(describeAdd({ found: 0, added: 0, folders: 0, cancelled: 3 }), 'Cancelled. 3 archives were not unpacked.')
  assert.equal(describeAdd({ found: 0, added: 0, folders: 0, cancelled: 1 }), 'Cancelled. 1 archive was not unpacked.')
  assert.equal(
    describeAdd({ found: 2, added: 2, folders: 0, cancelled: 2, unpacked: [{ name: 'a.zip', files: 3, bytes: 3 * 1024 * 1024, models: 2, reused: false }] }),
    'Added 2 models. Cancelled. 2 archives were not unpacked. Unpacked 1 archive (3 MB on disk).',
  )
  assert.doesNotMatch(describeAdd({ found: 0, added: 0, folders: 0, cancelled: 2 }), /could not be unpacked|another program/)
  assert.equal(describeAdd({ found: 1, added: 1, folders: 0 }), 'Added 1 model.', 'nothing changes when nothing was cancelled')
})

test('an unpacked Unity package with no model in it gets the export hint', () => {
  const text = describeAdd({ found: 0, added: 0, folders: 0, archives: 1, unpacked: [{ name: 'Avatar.unitypackage', files: 3, bytes: 10, models: 0 }] })
  assert.match(text, /Unity package/)
  const none = describeAdd({ found: 0, added: 0, folders: 0, archives: 1, unpacked: [{ name: 'Avatar.zip', files: 3, bytes: 10, models: 0 }] })
  assert.doesNotMatch(none, /Unity package/)
})
