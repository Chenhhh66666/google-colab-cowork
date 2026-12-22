import { assert, test } from 'orca/testing'
import { mkdir, mkdtemp, rm, writeFile, utimes, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readLocal, readLocalRoots } from './local'
import { recentEntriesForKind } from './presentation'

const pluginRoot = resolve(fileURLToPath(new URL('../', import.meta.url)))
const fixtureBase = join(pluginRoot, '.orca', 'test-fixtures')
async function fixture(run: (root: string) => Promise<void>) {
  // Generated test data belongs in the watcher's ignored output directory. Creating
  // it beside sources would reload the live worker on every fixture file change.
  await mkdir(fixtureBase, { recursive: true })
  const root = await mkdtemp(join(fixtureBase, 'scan-'))
  try { await run(root) } finally {
    // Recursive cleanup is restricted to the temporary directory inside this plugin.
    assert.equal(dirname(resolve(root)), fixtureBase)
    assert.ok(root.startsWith(join(pluginRoot, '.orca', 'test-fixtures', 'scan-')))
    await rm(root, { recursive: true, force: true })
  }
}
async function file(root: string, name: string, seconds: number) {
  const path = join(root, name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, 'sample output')
  const at = new Date(Date.now() - seconds * 1000)
  await utimes(path, at, at)
}

test('recent outputs are sorted across configured projects; models, cache and other roots are skipped', async () => {
  await fixture(async root => {
    await file(root, 'project-a/output.mp4', 20)
    await file(root, 'project-a/task.md', 10)
    await file(root, 'project-b/drafts/article.md', 5)
    for (const name of ['loras', 'node_modules', '.git', 'models', 'cache', '模型权重']) {
      await file(root, `project-a/${name}/invisible.json`, 0)
    }
    await file(root, 'project-a/README.md', 0)
    await file(root, 'project-a/model.safetensors', 0)
    await file(root, 'unrelated/newest.mp4', 0)
    const data = await readLocal(root, { projects: ['project-a', 'project-b'], limit: 2 })
    assert.deepEqual(data.recent.map(x => x.name), ['article.md', 'task.md'])
    assert.equal(data.recent[0].kind, 'record')
    assert.equal(data.scannedProjects, 2)
    assert.equal(data.folderCount, 3)
    assert.equal(data.folders.length, 3)
    assert.equal(data.limited, false)
  })
})
test('with no project list, every top-level folder is scanned', async () => {
  await fixture(async root => {
    await file(root, 'alpha/notes.md', 10)
    await file(root, 'beta/clip.mp4', 5)
    await file(root, '.hidden/secret.mp4', 0)
    const data = await readLocal(root)
    assert.deepEqual(data.recent.map(x => x.name), ['clip.mp4', 'notes.md'])
    assert.equal(data.scannedProjects, 2)
    assert.equal(data.folderCount, 2)
  })
})
test('scan respects directory, depth, entry and elapsed-time budgets', async () => {
  await fixture(async root => {
    await file(root, 'project/one/two/three/output.mp4', 0)
    for (const options of [{ maxDepth: 0 }, { maxDirectories: 1 }, { maxEntries: 1 }, { timeoutMs: 0 }]) {
      const data = await readLocal(root, { projects: ['project'], ...options })
      assert.equal(data.limited, true)
      assert.equal(data.recent.length, 0)
    }
    const controller = new AbortController(); controller.abort()
    assert.equal((await readLocal(root, { signal: controller.signal })).limited, true)
  })
})
test('junctions are not followed and missing roots reject for source-level fallback', async () => {
  await fixture(async root => {
    await file(root, 'outside/private.mp4', 0)
    await mkdir(join(root, 'project'))
    await symlink(join(root, 'outside'), join(root, 'project', 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    const data = await readLocal(root, { projects: ['project'] })
    assert.deepEqual(data.recent, [])
    await assert.rejects(readLocal(join(root, 'missing')))
  })
})

test('multi-root scanning aggregates enabled folders, skips disabled ones, isolates errors, and tags source roots', async () => {
  await fixture(async base => {
    const dirA = join(base, 'outputs-a')
    const dirB = join(base, 'outputs-b')
    const dirDisabled = join(base, 'outputs-disabled')
    await file(dirA, 'clip-proj/render.mp4', 10)
    await file(dirB, 'flat_poster.png', 5)
    await file(dirDisabled, 'ignored/secret.mp4', 0)

    const aggregated = await readLocalRoots([
      { path: dirA, label: '成片库', enabled: true },
      { path: dirB, label: '平面素材', enabled: true },
      { path: dirDisabled, label: '已停用目录', enabled: false },
      { path: join(base, 'does-not-exist'), label: '缺失目录', enabled: true }
    ], { limit: 50 })

    assert.equal(aggregated.recentLimit, 50)
    assert.equal(aggregated.roots?.length, 4)
    assert.equal(aggregated.roots?.[2].enabled, false)
    assert.equal(aggregated.roots?.[2].recentCount, 0)
    assert.ok(aggregated.roots?.[3].error)
    assert.deepEqual(aggregated.recent.map(r => r.name), ['flat_poster.png', 'render.mp4'])
    assert.equal(aggregated.recent[0].rootLabel, '平面素材')
    assert.equal(aggregated.recent[0].rootIndex, 1)
    assert.equal(aggregated.recent[1].rootLabel, '成片库')
    assert.equal(aggregated.recent[1].rootIndex, 0)
    assert.ok(aggregated.warning, 'partial root error surfaces warning while keeping healthy roots')
  })
})

test('a burst of new images does not crowd out older videos, audio, records or documents in category filters', async () => {
  await fixture(async root => {
    await file(root, 'proj/final_cut.mp4', 200)
    await file(root, 'proj/narration.wav', 190)
    await file(root, 'proj/report.pdf', 180)
    await file(root, 'proj/notes.md', 170)
    for (let i = 0; i < 30; i++) {
      await file(root, `proj/frames/frame_${String(i).padStart(2, '0')}.png`, i + 1)
    }
    const data = await readLocalRoots([{ path: root, label: 'Outputs', enabled: true }], { limit: 15 })
    assert.equal(data.recent.length, 15)
    assert.ok(data.recent.every(r => r.kind === 'image'), 'global top-15 are the newest images')
    assert.deepEqual(recentEntriesForKind(data, 'video').map(r => r.name), ['final_cut.mp4'])
    assert.deepEqual(recentEntriesForKind(data, 'audio').map(r => r.name), ['narration.wav'])
    assert.deepEqual(recentEntriesForKind(data, 'document').map(r => r.name), ['report.pdf'])
    assert.deepEqual(recentEntriesForKind(data, 'record').map(r => r.name), ['notes.md'])
    assert.equal(recentEntriesForKind(data, 'image').length, 15)
  })
})
