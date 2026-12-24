import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { host as panelHost } from 'orca'
import * as workerModule from './worker'
import { cacheFilePath, COLAB_SESSIONS_FALLBACK_TIMEOUT_MS, COLAB_STATUS_TIMEOUT_MS, collectSnapshot, initDriveSubfolders, installBundledSkills, LIBRARY_MIN_INTERVAL_MS, parseColabx, parseDriveList, parseQuota, parseSessions, quotaFailure, QUOTA_MIN_INTERVAL_MS, QUOTA_RATE_LIMIT_COOLDOWN_MS, readConfig, readLibrary, readQuota, readUiState, runCommand, runtimeConfigFilePath, sanitizeUiState, uiStateFilePath, writeRuntimeConfig, writeUiState } from './worker'
import { DEFAULT_CONFIG, MAX_RECENT_LIMIT, MIN_RECENT_LIMIT, mergeConfiguredAccounts, parseConfig, serializeColabAccountsConfig, serializeLocalRoots, type Config } from './config'
import { cacheSnapshot } from './cache'
import { createSnapshotService } from './snapshot-service'
import { emptySnapshot, sampleSnapshot } from './fixtures'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const TEST_CONFIG: Config = {
  ...DEFAULT_CONFIG, colabxPath: 'colabx.py', gdrivePath: 'gdrive.exe', driveFolderId: 'folder-id', localRoot: 'D:\\Projects'
}

test('usage discovers arbitrary account counts and preserves missing values', () => {
  const accounts = parseColabx('== one (one@example.com) ==\nCurrent balance: 1,200.25 compute units\nUsage rate: 0.00/hr\nActive assignments: 0\n== free (free@example.com) ==\n== third () ==\nCurrent balance: 2.50')
  assert.equal(accounts.length, 3)
  assert.deepEqual(accounts[0], { alias: 'one', email: 'one@example.com', balance: 1200.25, rate: 0, active: 0 })
  assert.deepEqual(accounts[1], { alias: 'free', email: 'free@example.com', balance: null, rate: null, active: null })
  assert.deepEqual(parseColabx('offline'), [])
})
test('sessions parses the installed CLI format and orphaned names', () => {
  const rows = parseSessions('[colab] Pruned 1 stale local session(s).\n[poem] gpu-1 | Hardware: T4 | Shape: High-RAM | Variant: GPU | Status: IDLE\n[?] cpu-2 | Hardware: CPU | Shape: Standard | Variant: DEFAULT', 'render')
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0], { account: 'render', name: 'poem', endpoint: 'gpu-1', hardware: 'T4', shape: 'High-RAM', variant: 'GPU', status: 'IDLE' })
  assert.equal(rows[1].name, '未命名会话')
  assert.deepEqual(parseSessions('[colab] No active sessions found on server.\r\n', 'acc1'), [])
  assert.throws(() => parseSessions('unexpected output', 'acc1'), /未识别/)
})
test('Drive parses the real JSON envelope, byte strings, unknown sizes and paging', () => {
  const result = parseDriveList(JSON.stringify({ ok: true, result: { account: 'library@example.com', folder: { name: '模型库' }, nextPageToken: 'more', files: [
    { id: 'a', name: 'model.safetensors', mimeType: 'application/octet-stream', size: '4000000000' },
    { id: 'b', name: 'loras', mimeType: 'application/vnd.google-apps.folder' },
    { id: 'c', name: 'unreported.bin', size: 'invalid' }
  ] } }))
  assert.equal(result.entries.length, 3)
  assert.equal(result.folder, '模型库')
  assert.equal(result.entries[1].kind, 'folder')
  assert.equal(result.entries[2].bytes, null)
  assert.equal(result.listedBytes, 4e9)
  assert.equal(result.sizePartial, true)
  assert.equal(result.hasMore, true)
  assert.equal(result.account, 'library@example.com')
  assert.equal(parseDriveList('{"ok":true,"result":{"files":[]}}').sizePartial, false)
})
test('Drive retains text compatibility including size fields', () => {
  const result = parseDriveList('2 files in folder root for a@example.com;\n<<<\na · models · folder · modified today\nb · model.safetensors · application/octet-stream · modified yesterday · 4 GB · owner a@example.com\n>>>')
  assert.equal(result.entries[0].id, 'a')
  assert.equal(result.entries[1].bytes, 4e9)
  assert.equal(result.entries[1].modified, 'yesterday')
  assert.equal(result.sizePartial, true)
  assert.throws(() => parseDriveList('{"ok":false,"error":{"message":"offline"}}'), /offline/)
  assert.throws(() => parseDriveList('not a file list'), /未识别/)
})
test('quota supports Drive storageQuota and unknown limits without inventing zero', () => {
  const quota = parseQuota('{"storageQuota":{"limit":"100000000000","usage":"32000000000","usageInDrive":"24000000000","usageInDriveTrash":"1000000000"},"user":{"emailAddress":"quota@example.com"}}')
  assert.deepEqual(quota, { status: 'ready', used: 32e9, limit: 100e9, driveUsed: 24e9, trashUsed: 1e9, account: 'quota@example.com' })
  assert.equal(parseQuota('{"result":{"storageQuota":{"usage":"0"}}}').used, 0)
  assert.equal(parseQuota('{"usage":"42"}').limit, null)
  assert.equal(parseQuota('{"data":{"storage_quota":{"usage":"42","limit":"100"}}}').used, 42)
  assert.throws(() => parseQuota('{}'), /未识别/)
  assert.throws(() => parseQuota('{"usage":"NaN"}'), /未识别/)
  assert.equal(quotaFailure(new Error("no credentials found: run 'gdrive auth login'")).status, 'login')
  assert.equal(quotaFailure(new Error('读取超时')).status, 'unavailable')
  assert.equal(quotaFailure(new Error("getting quota: googleapi: Error 403: Quota exceeded for quota metric 'Queries'")).error, 'Google Drive 查询限流，请稍后刷新。')
})
test('sources fail independently: working files survive Colab/quota/local failures', async () => {
  const result = await collectSnapshot({
    config: TEST_CONFIG,
    run: async (_file, args) => {
      if (args[0] === 'drive') {
        assert.ok(Number(args[args.indexOf('--limit') + 1]) <= 50, 'Orca Drive accepts at most 50 rows')
        return '{"ok":true,"result":{"files":[{"id":"a","name":"model.bin","size":"123"}]}}'
      }
      throw new Error(args[0] === 'readonly' ? 'no credentials found' : 'Colab unavailable')
    },
    local: async () => { throw new Error('D: unavailable') }
  })
  assert.equal(result.drive.entries[0].name, 'model.bin')
  assert.equal(result.drive.listedBytes, 123)
  assert.equal(result.drive.folderUrl, 'https://drive.google.com/drive/folders/folder-id')
  assert.equal(result.drive.quota.status, 'login')
  assert.equal(result.colab.error, 'Colab unavailable')
  assert.equal(result.local.error, 'D: unavailable')
})
test('installed gdrive quota text is supported even when --json was requested', () => {
  const quota = parseQuota('Used:  381.9 MB\nLimit: 5120.0 GB\nTrash: 0 B\n')
  assert.equal(quota.status, 'ready')
  assert.equal(quota.used, 381.9 * 1024 ** 2)
  assert.equal(quota.limit, 5120 * 1024 ** 3)
  assert.equal(quota.trashUsed, 0)
  assert.deepEqual(quota.display, { used: '381.9 MB', limit: '5120.0 GB', trash: '0 B' })
  assert.equal(parseQuota('Used: 0 B\nLimit: Unlimited\n').limit, null)
  assert.throws(() => parseQuota('Used: unknown\nLimit: 15 GB\n'), /未识别/)
})
test('per-account session failures do not hide other accounts or recent output', async () => {
  const calls: string[][] = []
  const result = await collectSnapshot({
    config: TEST_CONFIG,
    run: async (_file, inputArgs, options) => {
      const args = inputArgs[0].endsWith('.py') ? inputArgs.slice(1) : inputArgs
      assert.ok(options.timeoutMs > 0)
      calls.push(args)
      if (args[0] === 'usage') return '== alpha (a@x) ==\nCurrent balance: 20\n== beta (b@x) ==\nCurrent balance: 40'
      if (args[0] === 'run' && args[1] === 'alpha') throw new Error('会话超时')
      if (args[0] === 'run') return '[job] gpu-1 | Hardware: T4 | Shape: Standard | Variant: GPU'
      if (args[0] === 'drive') throw new Error('Drive offline')
      return '{"usage":"42","limit":"100"}'
    }, local: async () => emptySnapshot().local
  })
  assert.equal(result.colab.accounts.length, 2)
  assert.equal(result.colab.sessionGroups[0].error, '会话超时')
  assert.equal(result.colab.sessionGroups[1].sessions[0].name, 'job')
  assert.equal(result.drive.quota.used, 42)
  assert.equal(result.drive.error, 'Drive offline')
  assert.deepEqual(calls.filter(args => args[0] === 'run').map(args => args.slice(-1)[0]), ['status', 'sessions', 'status'])
})
test('command timeout and cancellation settle and terminate their child process', async () => {
  await assert.rejects(runCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 100 }), /读取超时/)
  const controller = new AbortController()
  const request = runCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 10000, signal: controller.signal })
  controller.abort()
  await assert.rejects(request, /读取已取消/)
})
test('server-confirmed idle accounts do not need redundant session requests', async () => {
  let sessions = 0
  const result = await collectSnapshot({ config: TEST_CONFIG, run: async (_file, args) => {
    if (args[0].endsWith('.py') && args[1] === 'usage') return '== idle (i@x) ==\nCurrent balance: 200\nUsage rate: 0\nActive assignments: 0'
    if (args[0].endsWith('.py')) { sessions++; return '[colab] No active sessions found on server.' }
    if (args[0] === 'drive') return '{"ok":true,"result":{"files":[]}}'
    return 'Used: 0 B\nLimit: 15 GB\nTrash: 0 B'
  }, local: async () => emptySnapshot().local })
  assert.equal(sessions, 0)
  assert.deepEqual(result.colab.sessionGroups, [{ alias: 'idle', sessions: [] }])
  assert.equal(result.colab.accounts[0].balance, 200)
})
test('nonzero commands surface a concise source error', async () => {
  await assert.rejects(runCommand(process.execPath, ['-e', 'process.stderr.write("offline");process.exit(7)'], { timeoutMs: 5000 }), /offline/)
})
test('read-only commands receive EOF and timed-out reads keep partial output', async () => {
  const output = await runCommand(process.execPath, ['-e', 'process.stdin.resume();process.stdin.on("end",()=>process.stdout.write("eof"))'], { timeoutMs: 5000 })
  assert.equal(output, 'eof')
  try {
    await runCommand(process.execPath, ['-e', 'process.stdout.write("== account (a@b) ==\\nCurrent balance: 12\\n");setInterval(()=>{},1000)'], { timeoutMs: 2000 })
    assert.fail('expected timeout')
  } catch (error) {
    assert.equal(parseColabx((error as { stdout: string }).stdout)[0].balance, 12)
  }
})
test('unconfigured settings skip every external command and explain what to configure', async () => {
  const calls: string[] = []
  let localCalls = 0
  const result = await collectSnapshot({
    run: async file => { calls.push(file); return '' },
    local: async () => { localCalls++; return emptySnapshot().local }
  })
  assert.deepEqual(calls, [])
  assert.equal(localCalls, 0)
  assert.match(result.colab.error ?? '', /未配置 colabx/)
  assert.equal(result.drive.folder, '模型库')
  assert.equal(result.drive.folderUrl, undefined)
  assert.match(result.drive.error ?? '', /未配置 Google Drive 文件夹 ID/)
  assert.equal(result.drive.quota.status, 'unconfigured')
  assert.match(result.local.error ?? '', /未配置本地工作区路径/)
})
test('parseConfig trims values, parses comma lists and falls back on missing settings', () => {
  assert.deepEqual(parseConfig(), DEFAULT_CONFIG)
  const config = parseConfig({
    colabxPath: ' /opt/colabx.py ', pythonCommand: ' ', driveFolderId: 'abc', driveSubfolders: 'loras, vae',
    localProjects: 'p1, p2', localRoot: 'D:\\Work', shareNote: '已共享给好友'
  })
  assert.equal(config.colabxPath, '/opt/colabx.py')
  assert.deepEqual(parseConfig({ colabAccounts: ' acc1 , acc2 ' }).colabAccounts, ['acc1', 'acc2'])
  assert.deepEqual(parseConfig({ colabAccounts: '' }).colabAccounts, [])
  assert.equal(config.pythonCommand, 'python')
  assert.equal(config.driveFolderId, 'abc')
  assert.deepEqual(config.driveSubfolders, ['loras', 'vae'])
  assert.deepEqual(config.localProjects, ['p1', 'p2'])
  assert.equal(config.localRoot, 'D:\\Work')
  assert.equal(config.shareNote, '已共享给好友')
  const off = parseConfig({ driveSubfolders: '', localProjects: '', orcaCommand: '  ', driveFolderName: '' })
  assert.deepEqual(off.driveSubfolders, [])
  assert.deepEqual(off.localProjects, [])
  assert.equal(off.orcaCommand, 'orca')
  assert.equal(off.driveFolderName, '模型库')
})
test('configured library attaches the folder link, share note and only requested subfolders', async () => {
  const calls: string[][] = []
  const config: Config = { ...TEST_CONFIG, driveFolderId: 'folder-123', driveSubfolders: ['loras'], shareNote: '已共享给好友' }
  const listing = await readLibrary(async (_file, args) => {
    calls.push(args)
    if (args[2] === 'folder-123') return JSON.stringify({ ok: true, result: { files: [
      { id: 'f1', name: 'loras', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'f2', name: 'other', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'm1', name: 'a.bin', size: '10' }
    ] } })
    return JSON.stringify({ ok: true, result: { files: [{ id: 'l1', name: 'x.safetensors', size: '5' }] } })
  }, undefined, undefined, config)
  assert.equal(listing.folder, '模型库')
  assert.equal(listing.folderUrl, 'https://drive.google.com/drive/folders/folder-123')
  assert.equal(listing.shareNote, '已共享给好友')
  assert.equal(listing.folders.length, 1)
  assert.equal(listing.folders[0].name, 'loras')
  assert.equal(listing.folders[0].bytes, 5)
  assert.equal(listing.libraryBytes, 15)
  assert.equal(calls.length, 2)
})

test('configured Colab account aliases are passed to colabx usage', async () => {
  const seen: string[][] = []
  const config: Config = { ...TEST_CONFIG, colabAccounts: ['acc1', 'acc2'] }
  const result = await collectSnapshot({ config, run: async (_file, args) => {
    if (args[0].endsWith('.py')) { seen.push(args.slice(1)); return '== acc1 (a@x) ==\nCurrent balance: 1\nUsage rate: 0\nActive assignments: 0\n\n== acc2 (b@x) ==\nCurrent balance: 2\nUsage rate: 0\nActive assignments: 0' }
    if (args[0] === 'drive') return '{"ok":true,"result":{"files":[]}}'
    return 'Used: 0 B\nLimit: 15 GB\nTrash: 0 B'
  }, local: async () => emptySnapshot().local })
  assert.deepEqual(seen, [['usage', 'acc1', 'acc2']])
  assert.deepEqual(result.colab.accounts.map(a => a.alias), ['acc1', 'acc2'])
})
test('Drive quota queries are throttled and rate limits trigger a cooldown', async () => {
  let clock = 1_000_000_000
  let calls = 0
  const ok = async () => { calls++; return 'Used: 10 GB\nLimit: 100 GB\nTrash: 0 B\n' }
  const limited = async () => { calls++; throw new Error("getting quota: googleapi: Error 403: Quota exceeded for quota metric 'Queries'") }
  const first = await readQuota(ok, { gdrivePath: 'gdrive.exe', now: () => clock })
  assert.equal(first.status, 'ready'); assert.equal(calls, 1)
  clock += QUOTA_MIN_INTERVAL_MS - 1
  const cached = await readQuota(ok, { gdrivePath: 'gdrive.exe', previous: first, now: () => clock })
  assert.equal(calls, 1); assert.equal(cached.fetchedAt, first.fetchedAt); assert.equal(cached.stale, false)
  clock += 1
  const second = await readQuota(ok, { gdrivePath: 'gdrive.exe', previous: first, now: () => clock })
  assert.equal(calls, 2); assert.equal(second.fetchedAt, clock)
  clock += QUOTA_MIN_INTERVAL_MS
  const throttled = await readQuota(limited, { gdrivePath: 'gdrive.exe', previous: second, now: () => clock })
  assert.equal(calls, 3); assert.equal(throttled.stale, true); assert.equal(throttled.used, second.used)
  assert.equal(throttled.error, 'Google Drive 查询限流，请稍后刷新。')
  assert.equal(throttled.retryAfter, clock + QUOTA_RATE_LIMIT_COOLDOWN_MS)
  clock += QUOTA_RATE_LIMIT_COOLDOWN_MS - 1
  const skipped = await readQuota(limited, { gdrivePath: 'gdrive.exe', previous: throttled, now: () => clock })
  assert.equal(calls, 3); assert.equal(skipped.stale, true)
  clock += 1
  const recovered = await readQuota(ok, { gdrivePath: 'gdrive.exe', previous: throttled, now: () => clock })
  assert.equal(calls, 4); assert.equal(recovered.stale, false); assert.equal(recovered.retryAfter, undefined)
})
test('Drive listings are throttled and back off after an error', async () => {
  let clock = 2_000_000_000
  let calls = 0
  const ok = async (_file: string, args: string[]) => {
    assert.equal(args[0], 'drive')
    calls++
    return '{"ok":true,"result":{"files":[{"id":"a","name":"model.bin","size":"123"}]}}'
  }
  const failing = async () => { calls++; throw new Error('Drive offline') }
  const first = await readLibrary(ok, undefined, undefined, TEST_CONFIG, { now: () => clock })
  assert.equal(calls, 1); assert.equal(first.listedBytes, 123)
  clock += LIBRARY_MIN_INTERVAL_MS - 1
  const cached = await readLibrary(ok, undefined, first, TEST_CONFIG, { now: () => clock })
  assert.equal(calls, 1); assert.equal(cached, first)
  clock += 1
  const second = await readLibrary(ok, undefined, first, TEST_CONFIG, { now: () => clock })
  assert.equal(calls, 2)
  clock += LIBRARY_MIN_INTERVAL_MS
  const failed = await readLibrary(failing, undefined, second, TEST_CONFIG, { now: () => clock })
  assert.equal(calls, 3); assert.equal(failed.stale, true); assert.equal(failed.error, 'Drive offline'); assert.equal(failed.listedBytes, 123)
  assert.ok((failed.retryAfter ?? 0) > clock)
  clock += 1000
  await readLibrary(failing, undefined, failed, TEST_CONFIG, { now: () => clock })
  assert.equal(calls, 3)
})
test('snapshot service serves a young snapshot without refreshing until forced', async () => {
  let clock = 5_000_000
  let refreshes = 0
  const service = createSnapshotService({
    cache: { read: async () => null, write: async () => undefined }, minRefreshMs: 120_000, now: () => clock, post: () => undefined,
    refresh: async () => { refreshes++; return { ...sampleSnapshot(), fetchedAt: clock } }
  })
  const first = await service.get()
  assert.equal(refreshes, 1); assert.equal(first.refreshing, false)
  clock += 60_000
  const again = await service.get()
  assert.equal(refreshes, 1); assert.equal(again.refreshing, false)
  await service.get(true)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(refreshes, 2)
  clock += 120_000
  await service.get()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(refreshes, 3)
  await service.stop()
})

test('cache file is kept outside the plugin folder so the installed tree stays verified', () => {
  const path = cacheFilePath()
  assert.equal(basename(path), 'cache.json')
  const pluginRoot = fileURLToPath(new URL('.', import.meta.url))
  const rel = relative(pluginRoot, path)
  assert.ok(isAbsolute(rel) || rel.startsWith('..'), 'cache must not live inside the plugin folder')
})

test('readConfig waits out transient default settings instead of trusting an empty config', async () => {
  let calls = 0
  const orca = { settings: { get: async () => {
    calls++
    return calls < 3 ? {} : { colabxPath: ' colabx.py ', localRoot: 'D:\\Projects' }
  } } } as unknown as Parameters<typeof readConfig>[0]
  const config = await readConfig(orca, 4)
  assert.equal(calls, 3)
  assert.equal(config.colabxPath, 'colabx.py')
  assert.equal(config.localRoot, 'D:\\Projects')
  const empty = { settings: { get: async () => ({}) } } as unknown as Parameters<typeof readConfig>[0]
  assert.equal((await readConfig(empty, 2)).colabxPath, '')
  const failing = { settings: { get: async () => { throw new Error('settings unavailable') } } } as unknown as Parameters<typeof readConfig>[0]
  try {
    await readConfig(failing, 2)
    assert.fail('expected settings failure to surface')
  } catch (error) {
    assert.match((error as Error).message, /settings unavailable/)
  }
})

test('disabled Colab accounts are preserved in snapshot but skipped from colabx usage and session requests', async () => {
  const seen: string[][] = []
  const config = parseConfig({
    colabxPath: 'colabx.py',
    colabAccountsConfig: serializeColabAccountsConfig([
      { alias: 'demo-acc1', label: '主力号', email: 'demo-acc1@example.com', enabled: true, driver: 'colabx' },
      { alias: 'demo-acc2', label: '备用号', email: 'demo-acc2@example.com', enabled: false, driver: 'colabx' }
    ]),
    driveFolderId: 'folder-id',
    localRoot: 'D:\\AIGC-Outputs'
  })
  const result = await collectSnapshot({
    config,
    run: async (_file, args) => {
      if (args[0].endsWith('.py')) {
        seen.push(args.slice(1))
        return '== demo-acc1 (demo-acc1@example.com) ==\nCurrent balance: 180.50 compute units\nUsage rate: 0.00/hr\nActive assignments: 0'
      }
      if (args[0] === 'drive') return '{"ok":true,"result":{"files":[]}}'
      return 'Used: 0 B\nLimit: 15 GB\nTrash: 0 B'
    },
    local: async () => emptySnapshot().local
  })
  assert.deepEqual(seen, [['usage', 'demo-acc1']])
  assert.equal(result.colab.accounts.length, 2)
  assert.equal(result.colab.accounts[0].enabled, true)
  assert.equal(result.colab.accounts[0].label, '主力号')
  assert.equal(result.colab.accounts[0].balance, 180.5)
  assert.equal(result.colab.accounts[1].enabled, false)
  assert.equal(result.colab.accounts[1].email, 'demo-acc2@example.com')
  assert.equal(result.colab.accounts[1].balance, null)

  // When every configured account is disabled, colabx is never called at all.
  const allOffCalls: string[][] = []
  const allOff = parseConfig({
    colabxPath: 'colabx.py',
    colabAccountsConfig: serializeColabAccountsConfig([
      { alias: 'demo-acc1', enabled: false, driver: 'colabx' }
    ])
  })
  const offSnap = await collectSnapshot({
    config: allOff,
    run: async (_file, args) => { allOffCalls.push(args); return '' },
    local: async () => emptySnapshot().local
  })
  assert.deepEqual(allOffCalls, [])
  assert.equal(offSnap.colab.error, undefined)
  assert.equal(offSnap.colab.accounts[0].enabled, false)
})

test('parseConfig maintains 100% backward compatibility with legacy localRoot and colabAccounts while supporting new fields', () => {
  const legacy = parseConfig({ localRoot: 'D:\\LegacyOutputs', colabAccounts: 'demo1, demo2' })
  assert.equal(legacy.localRoot, 'D:\\LegacyOutputs')
  assert.deepEqual(legacy.localRoots, [{ path: 'D:\\LegacyOutputs', label: 'LegacyOutputs', enabled: true }])
  assert.deepEqual(mergeConfiguredAccounts(legacy).map(a => ({ alias: a.alias, enabled: a.enabled })), [
    { alias: 'demo1', enabled: true },
    { alias: 'demo2', enabled: true }
  ])
  assert.equal(legacy.recentLimit, 24)

  const modern = parseConfig({
    localRoot: 'D:\\LegacyOutputs',
    localRoots: serializeLocalRoots([
      { path: 'D:\\Outputs-A', label: '视频成片', enabled: true },
      { path: 'E:\\Outputs-B', label: '图像素材', enabled: false }
    ]),
    colabAccounts: 'demo1,demo2',
    colabAccountsConfig: serializeColabAccountsConfig([
      { alias: 'demo1', label: '主力', enabled: false, driver: 'colabx' }
    ]),
    recentLimit: 100
  })
  assert.equal(modern.localRoots.length, 2)
  assert.equal(modern.localRoots[0].label, '视频成片')
  assert.equal(modern.localRoots[1].enabled, false)
  assert.equal(modern.recentLimit, 100)
  const merged = mergeConfiguredAccounts(modern)
  assert.equal(merged.find(a => a.alias === 'demo1')?.enabled, false)
  assert.equal(merged.find(a => a.alias === 'demo2')?.enabled, true)

  // Plain-text multi-root fallback & recentLimit clamping
  const plain = parseConfig({ localRoots: 'D:\\DirOne;E:\\DirTwo\nD:\\DirOne', recentLimit: 999 })
  assert.equal(plain.localRoots.length, 2)
  assert.equal(plain.recentLimit, MAX_RECENT_LIMIT)
  assert.equal(parseConfig({ recentLimit: 1 }).recentLimit, MIN_RECENT_LIMIT)
})

test('cacheSnapshot preserves new account, multi-root and recentByKind fields while keeping allowlist discipline', () => {
  const s = sampleSnapshot()
  s.colab.accounts[1].enabled = false
  s.local.recentLimit = 100
  s.local.recentByKind = { video: [s.local.recent[0]] }
  ;(s.colab.accounts[0] as any).secretToken = 'should-be-stripped'
  const cached = cacheSnapshot(s)
  assert.ok(cached)
  assert.equal(cached!.colab.accounts[1].enabled, false)
  assert.equal((cached!.colab.accounts[0] as any).secretToken, undefined)
  assert.equal(cached!.local.recentLimit, 100)
  assert.equal(cached!.local.roots?.length, 2)
  assert.equal(cached!.local.recentByKind?.video?.length, 1)
})

test('initDriveSubfolders creates missing folders and skips existing ones', async () => {
  const createdCalls: string[][] = []
  const config = parseConfig({ driveFolderId: 'demo-folder', driveSubfolders: 'loras,vae,checkpoints' })
  const outcome = await initDriveSubfolders(async (_file, args) => {
    if (args[1] === 'list') {
      return JSON.stringify({ ok: true, result: { files: [{ id: '1', name: 'loras', mimeType: 'application/vnd.google-apps.folder' }] } })
    }
    createdCalls.push(args)
    return JSON.stringify({ ok: true, result: { id: 'new-id' } })
  }, config)
  assert.deepEqual(outcome.existing, ['loras'])
  assert.deepEqual(outcome.created, ['vae', 'checkpoints'])
  assert.deepEqual(outcome.failed, [])
  assert.equal(createdCalls.length, 2)
})

test('writeRuntimeConfig and installBundledSkills operate strictly outside the plugin directory', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'colab-cowork-runtime-'))
  try {
    const cfgPath = join(tempDir, 'runtime-config.json')
    const config = parseConfig({
      colabAccountsConfig: serializeColabAccountsConfig([
        { alias: 'demo-acc1', enabled: true, driver: 'colabx' },
        { alias: 'demo-acc2', enabled: false, driver: 'colabx' }
      ]),
      driveFolderId: 'demo-folder-id',
      localRoots: serializeLocalRoots([{ path: 'D:\\AIGC-Outputs', label: 'AIGC-Outputs', enabled: true }]),
      recentLimit: 50
    })
    await writeRuntimeConfig(config, cfgPath)
    const written = JSON.parse(await readFile(cfgPath, 'utf8'))
    assert.deepEqual(written.enabledAccounts, ['demo-acc1'])
    assert.deepEqual(written.enabledLocalRoots, ['D:\\AIGC-Outputs'])
    assert.equal(written.recentLimit, 50)

    const pluginRoot = fileURLToPath(new URL('.', import.meta.url))
    const relRuntime = relative(pluginRoot, runtimeConfigFilePath())
    assert.ok(isAbsolute(relRuntime) || relRuntime.startsWith('..'), 'runtime-config.json must stay outside plugin dir')

    const skillsTarget = join(tempDir, 'agent-skills')
    const installed = await installBundledSkills(skillsTarget)
    assert.equal(installed.allInstalled, true)
    assert.deepEqual(installed.installedNow.sort(), ['colab-training-cowork', 'drive-model-library'])
    const trainingSkill = await readFile(join(skillsTarget, 'colab-training-cowork', 'SKILL.md'), 'utf8')
    assert.match(trainingSkill, /临时/)
    const driveSkill = await readFile(join(skillsTarget, 'drive-model-library', 'SKILL.md'), 'utf8')
    assert.match(driveSkill, /Google Drive/)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('bundled MCP server exposes Colab training & Drive model library tools and supports dry-run job planning', async () => {
  const mcpUrl = new URL('../tools/mcp-server.mjs', import.meta.url).href
  const mcp = await import(mcpUrl)
  const initResp = await mcp.handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  assert.equal(initResp.result.serverInfo.name, 'colab-cowork')
  const listResp = await mcp.handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
  const toolNames = listResp.result.tools.map((t: any) => t.name)
  assert.ok(toolNames.includes('cowork_colab_run'))
  assert.ok(toolNames.includes('cowork_drive_upload'))
  assert.ok(toolNames.includes('cowork_drive_init'))
  const runTool = listResp.result.tools.find((t: any) => t.name === 'cowork_colab_run')
  assert.match(runTool.description, /EPHEMERAL/i)

  const tempDir = await mkdtemp(join(tmpdir(), 'colab-cowork-mcp-'))
  const prevEnv = process.env.COLAB_COWORK_CONFIG
  try {
    const scriptFile = join(tempDir, 'train.py')
    await writeFile(scriptFile, 'print("hello training")\n')
    const cfgPath = join(tempDir, 'runtime-config.json')
    await writeRuntimeConfig(parseConfig({
      colabAccountsConfig: serializeColabAccountsConfig([{ alias: 'demo-acc1', enabled: true, driver: 'colabx' }]),
      driveFolderId: 'demo-folder',
      driveFolderName: 'AIGC_Models',
      localRoots: serializeLocalRoots([{ path: tempDir, label: 'DemoOutputs', enabled: true }])
    }), cfgPath)
    process.env.COLAB_COWORK_CONFIG = cfgPath
    const callResp = await mcp.handleRpcMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'cowork_colab_run',
        arguments: { script: scriptFile, gpu: 'T4', mount_drive: true, download: ['/content/out.mp4'], dry_run: true }
      }
    })
    assert.equal(callResp.result.isError, false)
    const parsed = JSON.parse(callResp.result.content[0].text)
    assert.equal(parsed.dryRun, true)
    assert.equal(parsed.account, 'demo-acc1')
    assert.equal(parsed.autoStop, true)
    assert.equal(parsed.driveModelDir, '/content/drive/MyDrive/AIGC_Models')
    assert.ok(parsed.steps.some((step: string[]) => step.includes('drivemount')))
    assert.ok(parsed.steps.some((step: string[]) => step.includes('stop')))
  } finally {
    if (prevEnv === undefined) delete process.env.COLAB_COWORK_CONFIG
    else process.env.COLAB_COWORK_CONFIG = prevEnv
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('UI collapsible state persists outside the plugin folder and sanitizes untrusted keys', async () => {
  const pluginRoot = fileURLToPath(new URL('.', import.meta.url))
  const relUi = relative(pluginRoot, uiStateFilePath())
  assert.ok(isAbsolute(relUi) || relUi.startsWith('..'), 'ui-state.json must stay outside the plugin folder')

  const tempDir = await mkdtemp(join(tmpdir(), 'colab-cowork-uistate-'))
  try {
    const filePath = join(tempDir, 'ui-state.json')
    assert.equal(await readUiState(filePath), null)

    const saved = await writeUiState({
      open: { colab: true, drive: false, recent: true, local: true, guide: false, extra: true },
      guideTouched: true,
      recentKind: 'video',
      showAll: true,
      injected: 'strip-me'
    }, filePath)
    assert.deepEqual(saved, {
      open: { colab: true, drive: false, recent: true, local: true, guide: false },
      guideTouched: true,
      recentKind: 'video',
      showAll: true
    })
    assert.equal((saved as any).injected, undefined)

    const restored = await readUiState(filePath)
    assert.deepEqual(restored, saved)
    assert.equal(sanitizeUiState('invalid'), null)
    assert.equal(sanitizeUiState({ open: { colab: true }, recentKind: 'unknown-kind' })?.recentKind, undefined)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('panel separates active sessions from account management and wires dual-layer UI state persistence', async () => {
  const panelJs = await readFile(fileURLToPath(new URL('./panel.js', import.meta.url)), 'utf8')
  const panelCss = await readFile(fileURLToPath(new URL('./panel.css', import.meta.url)), 'utf8')
  assert.match(panelJs, /function renderSessionsBlock/)
  assert.match(panelJs, /collapsible\('colab', '账号管理'/)
  assert.match(panelJs, /ui\.getState/)
  assert.match(panelJs, /ui\.setState/)
  assert.match(panelJs, /UI_STATE_STORAGE_KEY/)
  assert.match(panelJs, /account-list/)
  assert.match(panelCss, /\.sessions-section\s*\{/)
  assert.match(panelCss, /\.account-list,\s*\.root-list\s*\{/)
})

test('session fallback uses generous timeout, skips 0-instance accounts, preserves stale cache, and synthesizes usage fallback card', async () => {
  assert.ok(COLAB_STATUS_TIMEOUT_MS >= 20_000, 'status timeout must cover busy GPU kernel + CLI cold start')
  assert.ok(COLAB_SESSIONS_FALLBACK_TIMEOUT_MS >= 15_000, 'sessions fallback timeout must exceed ~7-8s CLI baseline')

  const seenTimeouts: { cmd: string; alias?: string; timeoutMs: number }[] = []
  // 1) Mixed active (acc1) + idle (acc2): status times out, sessions succeeds -> no group.error, acc2 skipped!
  const prev = sampleSnapshot()
  prev.colab.sessionGroups = [{
    alias: 'acc1',
    sessions: [{ account: 'acc1', name: 'job-a', endpoint: 'gpu-t4-1', hardware: 'T4', shape: 'High-RAM', variant: 'GPU', status: 'BUSY', running: 'train.py' }]
  }]
  const degraded = await collectSnapshot({
    config: TEST_CONFIG,
    run: async (_file, args, opts) => {
      if (args[0].endsWith('.py')) {
        seenTimeouts.push({ cmd: args[1] === 'run' ? args[3] : args[1], alias: args[1] === 'run' ? args[2] : undefined, timeoutMs: opts.timeoutMs })
        if (args[1] === 'usage') {
          return '== acc1 (demo1@example.com) ==\nCurrent balance: 183.00\nUsage rate: 2.17/hr\nActive assignments: 1\n== acc2 (demo2@example.com) ==\nCurrent balance: 184.45\nUsage rate: 0.00/hr\nActive assignments: 0'
        }
        if (args[1] === 'run' && args[3] === 'status') throw new Error('读取超时（22 秒），可稍后刷新')
        if (args[1] === 'run' && args[3] === 'sessions') return '[job-a] gpu-t4-1 | Hardware: T4 | Shape: High-RAM | Variant: GPU'
      }
      if (args[0] === 'drive') return '{"ok":true,"result":{"files":[]}}'
      return 'Used: 0 B\nLimit: 15 GB\nTrash: 0 B'
    },
    local: async () => emptySnapshot().local
  }, undefined, prev)

  assert.equal(seenTimeouts.some(t => t.alias === 'acc2'), false, '0-instance acc2 must not trigger session calls')
  const sessionsCall = seenTimeouts.find(t => t.cmd === 'sessions')
  assert.ok(sessionsCall && sessionsCall.timeoutMs >= 15_000, 'fallback sessions call must get >= 15s timeout')
  assert.equal(degraded.colab.sessionGroups[0].error, undefined, 'successful sessions fallback should not raise alarming group error')
  assert.equal(degraded.colab.sessionGroups[0].sessions[0].running, 'train.py', 'preserve last known running file for same endpoint')
  assert.equal(degraded.colab.sessionGroups[0].sessions[0].status, 'BUSY')

  // 2) Both status & sessions fail WITH previous real session -> preserves stale real session (never wipes to empty!)
  const preserved = await collectSnapshot({
    config: TEST_CONFIG,
    run: async (_file, args) => {
      if (args[0].endsWith('.py') && args[1] === 'usage') return '== acc1 (demo1@example.com) ==\nCurrent balance: 180\nUsage rate: 2.17/hr\nActive assignments: 1'
      if (args[0].endsWith('.py')) throw new Error('读取超时（18 秒），可稍后刷新')
      if (args[0] === 'drive') return '{"ok":true,"result":{"files":[]}}'
      return 'Used: 0 B\nLimit: 15 GB\nTrash: 0 B'
    },
    local: async () => emptySnapshot().local
  }, undefined, prev)
  assert.equal(preserved.colab.sessionGroups[0].sessions.length, 1)
  assert.equal(preserved.colab.sessionGroups[0].sessions[0].stale, true)
  assert.equal(preserved.colab.sessionGroups[0].sessions[0].hardware, 'T4')

  // 3) Both status & sessions fail WITHOUT previous cache, but usage confirms active=1 -> synthesizes usage fallback card!
  const inferred = await collectSnapshot({
    config: TEST_CONFIG,
    run: async (_file, args) => {
      if (args[0].endsWith('.py') && args[1] === 'usage') return '== acc1 (demo1@example.com) ==\nCurrent balance: 180\nUsage rate: 2.17/hr\nActive assignments: 1'
      if (args[0].endsWith('.py')) throw new Error('network error')
      if (args[0] === 'drive') return '{"ok":true,"result":{"files":[]}}'
      return 'Used: 0 B\nLimit: 15 GB\nTrash: 0 B'
    },
    local: async () => emptySnapshot().local
  })
  assert.equal(inferred.colab.sessionGroups[0].sessions.length, 1)
  assert.equal(inferred.colab.sessionGroups[0].sessions[0].inferred, true)
  assert.equal(inferred.colab.sessionGroups[0].sessions[0].rate, 2.17)
  assert.equal(inferred.colab.sessionGroups[0].sessions[0].status, 'RUNNING')
  const cachedInferred = cacheSnapshot(inferred)
  assert.equal(cachedInferred?.colab.sessionGroups[0].sessions[0].inferred, true)
  assert.equal(cachedInferred?.colab.sessionGroups[0].sessions[0].rate, 2.17)
})

test('panel routes every plugin.request through plainJson sanitization and translates host errors to Chinese', async () => {
  const panelJs = await readFile(fileURLToPath(new URL('./panel.js', import.meta.url)), 'utf8')
  const directCalls = panelJs.match(/orca\.plugin\.request\s*\(/g) ?? []
  assert.equal(directCalls.length, 3, 'orca.plugin.request must only appear inside requestWorker wrapper')
  assert.match(panelJs, /function plainJson\(value\)/)
  assert.match(panelJs, /function requestWorker\(name, input, options\)/)
  assert.equal(/\|\|\s*undefined/.test(panelJs), false, 'panel payloads must never embed undefined-valued object keys')
  assert.match(panelJs, /code === 'invalid_params'/)

  // Verify with Orca's real host schema validator: clean plain JSON succeeds with zero refusals.
  const h = mockHost({
    requests: {
      'colab.addAccount': async () => ({ snapshot: emptySnapshot() }),
      'local.addRoots': async () => ({ snapshot: emptySnapshot(), added: 1, skipped: 0 })
    }
  })
  const p = await mount({
    default: () => null,
    setup: () => {
      void (async () => {
        await panelHost.call('plugin.request', {
          name: 'colab.addAccount',
          input: { alias: 'pro1', driver: 'colabx', useBundledColabx: true, startLogin: false },
          timeoutMs: 60000
        })
        await panelHost.call('plugin.request', {
          name: 'local.addRoots',
          input: { paths: ['D:\\DemoOutputs'] },
          timeoutMs: 60000
        })
      })()
    }
  }, { host: h })
  await p.settled()
  assert.deepEqual(h.refusals, [])
  await p.unmount()
})

test('zero-config worker handlers accept omitted or blank optional fields and return friendly Chinese errors on invalid input', async () => {
  const tempBase = await mkdtemp(join(tmpdir(), 'colab-cowork-zerocfg-'))
  const prevLocalAppData = process.env.LOCALAPPDATA
  const prevXdgCache = process.env.XDG_CACHE_HOME
  process.env.LOCALAPPDATA = tempBase
  process.env.XDG_CACHE_HOME = tempBase
  const host = mockHost({ settings: {} })
  const worker = await mountWorker(workerModule, { host })
  try {
    // 1) Zero-config addAccount with only required alias + bundled colabx (label/email/colabxPath omitted)
    const first = await worker.request('colab.addAccount', {
      alias: 'pro1',
      driver: 'colabx',
      useBundledColabx: true,
      startLogin: false
    })
    assert.ok(first.snapshot.colab.accounts.some(a => a.alias === 'pro1'))
    const savedAfterFirst = JSON.parse(String(host.data().settings.colabAccountsConfig))
    assert.deepEqual(savedAfterFirst, [{ alias: 'pro1', enabled: true, driver: 'colabx' }])
    assert.match(String(host.data().settings.colabxPath), /colabx\.py$/i)

    // 2) Optional fields passed as empty/whitespace strings are accepted and stripped cleanly
    const postsBeforeSecond = worker.posts.length
    const second = await worker.request('colab.addAccount', {
      alias: 'pro2',
      label: '   ',
      email: '',
      colabxPath: '',
      driver: 'colabx',
      useBundledColabx: true,
      startLogin: false
    })
    assert.ok(second.snapshot)
    const savedAfterSecond = JSON.parse(String(host.data().settings.colabAccountsConfig))
    assert.equal(savedAfterSecond.length, 2)
    assert.equal(savedAfterSecond[1].alias, 'pro2')
    assert.equal(savedAfterSecond[1].label, undefined)
    assert.equal(savedAfterSecond[1].email, undefined)
    // Wait for background refresh post if service returned cached refreshing snapshot immediately
    if (!second.snapshot.colab.accounts.some(a => a.alias === 'pro2')) {
      for (let i = 0; i < 40 && worker.posts.length <= postsBeforeSecond; i++) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      const latestPost = worker.posts[worker.posts.length - 1]?.payload as any
      assert.ok(latestPost?.colab?.accounts?.some((a: any) => a.alias === 'pro2'))
    }

    // 3) Duplicate and invalid aliases produce friendly Chinese errors
    await assert.rejects(
      worker.request('colab.addAccount', { alias: 'pro1', useBundledColabx: true, startLogin: false }),
      /已存在/
    )
    await assert.rejects(
      worker.request('colab.addAccount', { alias: 'bad alias!', useBundledColabx: true, startLogin: false }),
      /账号别名仅支持/
    )

    // 4) Manual local root addition with omitted or blank optional label succeeds cleanly
    const dirA = join(tempBase, 'outputs-a')
    const dirB = join(tempBase, 'outputs-b')
    const addedA = await worker.request('local.addRoots', { paths: [dirA] })
    assert.equal(addedA.added, 1)
    const addedB = await worker.request('local.addRoots', { paths: [dirB], label: '   ' })
    assert.equal(addedB.added, 1)
    const savedRoots = JSON.parse(String(host.data().settings.localRoots))
    assert.equal(savedRoots.length, 2)
    assert.equal(savedRoots[0].label, 'outputs-a')
    assert.equal(savedRoots[1].label, 'outputs-b')

    await assert.rejects(
      worker.request('local.addRoots', { paths: [] }),
      /请提供至少一个有效/
    )
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    if (prevLocalAppData === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocalAppData
    if (prevXdgCache === undefined) delete process.env.XDG_CACHE_HOME
    else process.env.XDG_CACHE_HOME = prevXdgCache
    await rm(tempBase, { recursive: true, force: true })
  }

  // 5) Unconfigured colab.addAccount with useBundledColabx=false and blank colabxPath gives friendly Chinese error
  const tempBase2 = await mkdtemp(join(tmpdir(), 'colab-cowork-nobundle-'))
  process.env.LOCALAPPDATA = tempBase2
  process.env.XDG_CACHE_HOME = tempBase2
  const host2 = mockHost({ settings: {} })
  const worker2 = await mountWorker(workerModule, { host: host2 })
  try {
    await assert.rejects(
      worker2.request('colab.addAccount', { alias: 'pro1', useBundledColabx: false, startLogin: false }),
      /未配置 colabx\.py 路径/
    )
    assert.deepEqual(worker2.refusals, [])
  } finally {
    await worker2.deactivate()
    if (prevLocalAppData === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocalAppData
    if (prevXdgCache === undefined) delete process.env.XDG_CACHE_HOME
    else process.env.XDG_CACHE_HOME = prevXdgCache
    await rm(tempBase2, { recursive: true, force: true })
  }
})
