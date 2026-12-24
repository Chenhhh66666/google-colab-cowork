import type { OrcaWorkerApi } from 'orca/worker'
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type {
  ColabAccount, ColabData, ColabSession, DoctorCheck, DoctorReport,
  DriveData, DriveEntry, DriveFolderUsage, DriveQuota, InstalledSkillsStatus, LoginLaunchResult, PanelUiState, RecentKind, Snapshot
} from './protocol'
import { readLocal, readLocalRoots } from './local'
import { openMediaFile, readPreviewChunk } from './preview'
import { executionFile } from './machines'
import { fileSnapshotCache } from './cache'
import { createSnapshotService } from './snapshot-service'
import { isFolderPickerSupported, pickFolders } from './dialog'
import {
  clampRecentLimit, DEFAULT_CONFIG, folderLabel, hasAnyConfiguredSource, isValidAlias,
  mergeConfiguredAccounts, normalizePathKey, parseConfig, resolveOrcaCommand,
  serializeColabAccountsConfig, serializeLocalRoots,
  type Config, type ConfiguredColabAccount, type LocalRootConfig
} from './config'

type CommandOptions = { timeoutMs: number; signal?: AbortSignal }
export type CommandRunner = (file: string, args: string[], options: CommandOptions) => Promise<string>
export type SnapshotSources = { run: CommandRunner; local: typeof readLocal; delay?: RetryDelay; config?: Config; now?: () => number }
export type RetryDelay = (ms: number, signal?: AbortSignal) => Promise<void>
const delay: RetryDelay = (ms, signal) => wait(ms, undefined, { signal })

export function pluginRootDir(): string {
  return resolve(fileURLToPath(new URL('..', import.meta.url)))
}

export function bundledColabxPath(): string {
  return join(pluginRootDir(), 'tools', 'colabx.py')
}

export function bundledCoworkCliPath(): string {
  return join(pluginRootDir(), 'tools', 'cowork.py')
}

export const BUNDLED_SKILLS = [
  { name: 'colab-training-cowork', title: 'Colab 算力调度与训练闭环' },
  { name: 'drive-model-library', title: 'Google Drive 模型库存储与同步' }
] as const

export function defaultAgentSkillsDir(): string {
  return join(homedir(), '.agents', 'skills')
}

export function getInstalledSkillsStatus(targetDir = defaultAgentSkillsDir()): InstalledSkillsStatus {
  const skills = BUNDLED_SKILLS.map(skill => {
    const sourcePath = join(pluginRootDir(), 'skills', skill.name, 'SKILL.md')
    const targetPath = join(targetDir, skill.name, 'SKILL.md')
    return {
      name: skill.name,
      title: skill.title,
      installed: existsSync(targetPath),
      sourcePath,
      targetPath
    }
  })
  return { targetDir, skills, allInstalled: skills.every(s => s.installed) }
}

/** Copies the bundled SKILL.md packages into the user's shared agent skills folder on explicit user action. */
export async function installBundledSkills(targetDir = defaultAgentSkillsDir()): Promise<InstalledSkillsStatus & { installedNow: string[] }> {
  const installedNow: string[] = []
  for (const skill of BUNDLED_SKILLS) {
    const sourcePath = join(pluginRootDir(), 'skills', skill.name, 'SKILL.md')
    if (!existsSync(sourcePath)) throw new Error(`缺少插件内置 Skill 文件：${skill.name}`)
    const targetPath = join(targetDir, skill.name, 'SKILL.md')
    await mkdir(dirname(targetPath), { recursive: true })
    await copyFile(sourcePath, targetPath)
    installedNow.push(skill.name)
  }
  return { ...getInstalledSkillsStatus(targetDir), installedNow }
}

/** The Orca worker may not inherit the shell's proxy env; fall back to Windows' system proxy. */
let proxyPromise: Promise<Record<string, string>> | undefined
function systemProxyEnv(): Promise<Record<string, string>> {
  return proxyPromise ??= new Promise(resolveProxy => {
    if (process.platform !== 'win32' || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY) {
      resolveProxy({}); return
    }
    execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], {
      encoding: 'utf8', windowsHide: true, timeout: 3000
    }, (error, stdout) => {
      if (error) { resolveProxy({}); return }
      const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(stdout)
      const server = stdout.match(/ProxyServer\s+REG_SZ\s+(\S+)/i)?.[1]
      if (!enabled || !server) { resolveProxy({}); return }
      const url = /^[a-z]+:\/\//i.test(server) ? server : 'http://' + server
      resolveProxy({ HTTPS_PROXY: url, HTTP_PROXY: url, ALL_PROXY: url })
    })
  })
}

/** Deadlines/abort terminate our own process tree, including colabx's CLI child. */
export const runCommand: CommandRunner = async (file, args, { timeoutMs, signal }) => {
  const proxy = await systemProxyEnv()
  return new Promise((resolveCmd, reject) => {
    if (signal?.aborted) { reject(new Error('读取已取消')); return }
    let stopping = false, captured = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel) }
    const child = execFile(file, args, {
      encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024,
      env: {
        ...process.env,
        ...proxy,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUNBUFFERED: '1',
        PYTHONDONTWRITEBYTECODE: '1',
        NO_COLOR: '1'
      }
    }, (error, stdout, stderr) => {
      if (stopping) return
      cleanup()
      if (!error) { resolveCmd(stdout); return }
      let detail = error.code === 'ENOENT' ? '读取工具未安装或路径不可用' : (stderr.trim() || stdout.trim() || '命令执行失败')
      try { detail = JSON.parse(detail).error?.message ?? detail } catch { /* text CLI */ }
      reject(Object.assign(new Error(shortError(detail)), { stdout }))
    })
    // These are read-only commands: EOF prevents an expired-login prompt from waiting
    // forever on a pipe. Unbuffered output also preserves any successful account reads.
    child.stdin?.end()
    child.stdout?.on('data', chunk => { captured = (captured + chunk).slice(-1024 * 1024) })
    // A manual timeout kills the Windows child tree before the wrapper exits.
    // execFile's built-in timeout kills just the wrapper and can leave colab running.
    const stop = (message: string) => {
      if (stopping) return
      stopping = true
      cleanup()
      const finish = () => { child.kill(); reject(Object.assign(new Error(message), { stdout: captured })) }
      if (process.platform === 'win32' && child.pid) {
        execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 2000 }, finish)
      } else finish()
    }
    function cancel() { stop('读取已取消') }
    timer = setTimeout(() => stop(`读取超时（${Math.ceil(timeoutMs / 1000)} 秒），可稍后刷新`), timeoutMs)
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
  })
}

export function shortError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\x1b\[[0-9;]*m/g, '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 220)
}
function numeric(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}
function json(stdout: string): any { return JSON.parse(stdout.replace(/^\uFEFF/, '').trim()) }
function unwrap(data: any): any {
  if (data?.ok === false || data?.error) throw new Error(data.error?.message || data.error || '数据源返回错误')
  return data?.result ?? data?.data ?? data
}

export function parseColabx(stdout: string): ColabAccount[] {
  const accounts: ColabAccount[] = []
  let current: ColabAccount | undefined
  for (const raw of stdout.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)) {
    const line = raw.trim(), head = line.match(/^==\s*(\S+)\s*\(([^)]*)\)\s*==$/)
    if (head) {
      const rawEmail = head[2].trim()
      const notLoggedInHeader = /^not logged in$/i.test(rawEmail)
      current = {
        alias: head[1],
        email: notLoggedInHeader ? '' : rawEmail,
        balance: null,
        rate: null,
        active: null,
        ...(notLoggedInHeader ? { unauthenticated: true } : {})
      }
      accounts.push(current)
    } else if (current) {
      if (/^not logged in$/i.test(line)) {
        current.unauthenticated = true
        continue
      }
      const value = line.match(/^(Current balance|Usage rate|Active assignments):\s*([\d,.]+)/)
      if (value) {
        const key = value[1] === 'Current balance' ? 'balance' : value[1] === 'Usage rate' ? 'rate' : 'active'
        current[key] = numeric(value[2].replace(/,/g, ''))
      }
    }
  }
  return accounts
}

/** Verified google-colab-cli 0.8.1 format; ignore log lines rather than invent sessions. */
export function parseSessions(stdout: string, account: string): ColabSession[] {
  if (/No active sessions(?: found)?(?: on server)?\./i.test(stdout)) return []
  const sessions: ColabSession[] = []
  for (const raw of stdout.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)) {
    const parts = raw.trim().split(/\s*\|\s*/), head = parts[0].match(/^\[([^\]]+)\]\s+(\S+)$/)
    if (!head || !parts.some(p => p.startsWith('Hardware:'))) continue
    const field = (label: string) => parts.find(p => p.startsWith(label + ':'))?.slice(label.length + 1).trim() || ''
    const rawStatus = field('Status'), running = executionFile(rawStatus)
    const status = rawStatus.match(/^(BUSY|IDLE|RUNNING|PENDING)\b/i)?.[1].toUpperCase() ?? (rawStatus ? 'UNKNOWN' : '')
    sessions.push({ account, name: head[1] === '?' ? '未命名会话' : head[1], endpoint: head[2],
      hardware: field('Hardware'), shape: field('Shape'), variant: field('Variant'), status, ...(running ? { running } : {}) })
  }
  if (!sessions.length) throw new Error('会话详情暂不可用（未识别的 CLI 输出）')
  return sessions
}

function textBytes(text: string, base = 1000): number | null {
  const m = text.match(/^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)$/i)
  if (!m) return null
  const power = ['b', 'kb', 'mb', 'gb', 'tb'].indexOf(m[2].toLowerCase().replace('i', ''))
  return Number(m[1]) * (/i/i.test(m[2]) ? 1024 : base) ** power
}

/** Prefer JSON; retain text compatibility for older Orca versions and saved fixtures. */
export function parseDriveList(stdout: string): Omit<DriveData, 'quota'> {
  let account = '', folder = '', hasMore = false
  const entries: DriveEntry[] = []
  if (/^[\s\uFEFF]*[\[{]/.test(stdout)) {
    const data = unwrap(json(stdout)), files = Array.isArray(data) ? data : data.files ?? data.entries
    if (!Array.isArray(files)) throw new Error('未识别的 Drive 文件清单')
    account = data.account ?? ''
    folder = data.folder?.name ?? folder
    hasMore = Boolean(data.nextPageToken ?? data.next_page_token ?? data.hasMore)
    for (const f of files) {
      if (typeof f.name !== 'string') continue
      entries.push({ id: String(f.id ?? ''), name: f.name,
        kind: f.mimeType === 'application/vnd.google-apps.folder' ? 'folder' : String(f.mimeType ?? f.kind ?? 'file'),
        modified: String(f.modifiedTime ?? f.modifiedAt ?? f.modified ?? ''), bytes: numeric(f.size ?? f.bytes) })
    }
  } else {
    account = stdout.match(/for\s+(\S+);/)?.[1] ?? ''
    if (!stdout.includes('<<<') || !stdout.includes('>>>')) throw new Error('未识别的 Drive 文件清单')
    for (const line of stdout.split('<<<')[1].split('>>>')[0].split(/\r?\n/)) {
      const parts = line.trim().split(' · ')
      if (parts.length < 3) continue
      entries.push({ id: parts[0], name: parts[1], kind: parts[2],
        modified: (parts.find(p => p.startsWith('modified ')) ?? '').replace(/^modified\s*/, ''),
        bytes: parts.map(part => textBytes(part)).find(n => n !== null) ?? null })
    }
  }
  const listedBytes = entries.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0)
  const sizePartial = hasMore || entries.some(entry => entry.kind === 'folder' || entry.bytes === null)
  return { folder, account, entries, listedBytes, sizePartial, hasMore }
}

/** Drive v3 About/storageQuota: byte strings and JSON envelopes are supported. */
export function parseQuota(stdout: string): DriveQuota {
  if (!/^[\s\uFEFF]*\{/.test(stdout)) {
    // This installed gdrive accepts --json but quota still emits rounded text.
    // Keep those labels verbatim; byte estimates are only for the progress ratio.
    const lines = stdout.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)
    const field = (label: string) => lines.find(line => new RegExp(`^${label}:`, 'i').test(line.trim()))?.split(':').slice(1).join(':').trim() ?? null
    const usedText = field('Used'), limitText = field('Limit'), trashText = field('Trash')
    const used = usedText ? textBytes(usedText, 1024) : null
    if (used === null || !usedText) throw new Error('未识别的存储配额，等待工具返回已用空间')
    return { status: 'ready', used, limit: limitText ? textBytes(limitText, 1024) : null,
      trashUsed: trashText ? textBytes(trashText, 1024) : null, driveUsed: null, account: '',
      display: { used: usedText, limit: limitText, trash: trashText } }
  }
  const data = unwrap(json(stdout)), q = data.storageQuota ?? data.storage_quota ?? data.quota ?? data
  const used = numeric(q.usage ?? q.used ?? q.usedBytes ?? q.used_bytes)
  if (used === null) throw new Error('未识别的存储配额，等待工具返回已用字节数')
  return { status: 'ready', used, limit: numeric(q.limit ?? q.total ?? q.limitBytes ?? q.total_bytes),
    driveUsed: numeric(q.usageInDrive ?? q.usage_in_drive), trashUsed: numeric(q.usageInDriveTrash ?? q.usage_in_drive_trash),
    account: String(data.user?.emailAddress ?? data.account ?? '') }
}
export function quotaFailure(error: unknown): DriveQuota {
  const message = shortError(error)
  const login = /no credentials|not (?:logged|signed) in|auth(?:entication)? required|invalid_grant|(?:token|credential).*expired|\b401\b|auth login|log in/i.test(message)
  const limited = /quota exceeded|rate.?limit|too many requests|\b429\b/i.test(message)
  return { status: login ? 'login' : 'unavailable', used: null, limit: null, driveUsed: null, trashUsed: null, account: '',
    error: login ? 'gdrive 尚未登录，完成登录后刷新即可查看总存储。' : limited ? 'Google Drive 查询限流，请稍后刷新。' : message }
}

const NEEDS_SETTING = '请在 Orca 设置 → 插件 → Google Colab Cowork 中填写。'

let colabQueue: Promise<unknown> = Promise.resolve()
function getColab(run: CommandRunner, signal?: AbortSignal, previous?: ColabData, config: Config = DEFAULT_CONFIG): Promise<ColabData> {
  // Concurrent panel requests share one credential slot. Queue complete reads,
  // without caching their data or depending on this queue after a worker restart.
  const request = colabQueue.then(() => readColab(run, signal, previous, config))
  colabQueue = request.catch(() => undefined)
  return request
}

/** Realistic CLI timeouts: colab CLI cold start + keyring + proxy takes ~7-8s per command. */
export const COLAB_USAGE_TIMEOUT_MS = 40_000
export const COLAB_STATUS_TIMEOUT_MS = 22_000
export const COLAB_SESSIONS_FALLBACK_TIMEOUT_MS = 18_000

function inferredSessionFromUsage(account: ColabAccount): ColabSession {
  const count = account.active ?? 1
  const burning = account.rate !== null && account.rate > 0
  return {
    account: account.alias,
    name: count > 1 ? `${account.alias}（${count} 个活跃实例）` : `${account.alias} 运行中实例`,
    endpoint: '',
    hardware: '',
    shape: '',
    variant: '',
    status: burning ? 'RUNNING' : 'ACTIVE',
    inferred: true,
    activeCount: count,
    rate: account.rate
  }
}

async function readColab(run: CommandRunner, signal?: AbortSignal, previous?: ColabData, config: Config = DEFAULT_CONFIG): Promise<ColabData> {
  const canUseBundled = existsSync(bundledColabxPath())
  const configuredList = mergeConfiguredAccounts(config)

  if (!config.colabxPath) {
    const accounts: ColabAccount[] = configuredList.map(item => ({
      alias: item.alias,
      ...(item.label ? { label: item.label } : {}),
      email: item.email || previous?.accounts.find(a => a.alias === item.alias)?.email || '',
      enabled: item.enabled,
      driver: 'colabx',
      balance: null,
      rate: null,
      active: null
    }))
    return {
      accounts,
      sessionGroups: [],
      configured: false,
      canUseBundledColabx: canUseBundled,
      error: `未配置 colabx.py 路径：${NEEDS_SETTING}`,
      fetchedAt: Date.now(),
      stale: false
    }
  }

  const enabledConfigured = configuredList.filter(item => item.enabled)
  const configuredMap = new Map(configuredList.map(item => [item.alias.toLowerCase(), item]))

  // If the user explicitly configured accounts and toggled every one of them OFF,
  // skip all external colabx calls cleanly without error.
  if (configuredList.length > 0 && enabledConfigured.length === 0) {
    const accounts: ColabAccount[] = configuredList.map(item => ({
      alias: item.alias,
      ...(item.label ? { label: item.label } : {}),
      email: item.email || previous?.accounts.find(a => a.alias.toLowerCase() === item.alias.toLowerCase())?.email || '',
      enabled: false,
      driver: 'colabx',
      balance: null,
      rate: null,
      active: null
    }))
    return {
      accounts,
      sessionGroups: [],
      configured: true,
      canUseBundledColabx: canUseBundled,
      fetchedAt: Date.now(),
      stale: false
    }
  }

  const queryAliases = configuredList.length > 0 ? enabledConfigured.map(item => item.alias) : []
  const result: ColabData = { accounts: [], sessionGroups: [], configured: true, canUseBundledColabx: canUseBundled }
  const expectedAccounts = Math.max(2, queryAliases.length || previous?.accounts.length || 2)
  const deadline = Date.now() + Math.max(75_000, COLAB_USAGE_TIMEOUT_MS + expectedAccounts * 25_000)
  let queriedAccounts: ColabAccount[] = []

  try {
    queriedAccounts = parseColabx(await run(config.pythonCommand, [config.colabxPath, 'usage', ...queryAliases], { timeoutMs: COLAB_USAGE_TIMEOUT_MS, signal }))
    if (!queriedAccounts.length && configuredList.length === 0) {
      result.error = '没有读取到 Colab 账号，请检查 colabx 登录状态。'
    }
  } catch (error) {
    queriedAccounts = parseColabx((error as { stdout?: string }).stdout ?? '')
    // When some enabled accounts are unauthenticated, colabx exits with 1 even though
    // it printed structured account headers with "not logged in". Don't hide valid accounts
    // behind a generic error if every account was parsed.
    const allParsed = queriedAccounts.length > 0 && (queryAliases.length === 0 || queriedAccounts.length >= queryAliases.length)
    if (!allParsed || !queriedAccounts.some(a => a.unauthenticated)) {
      result.error = shortError(error)
    }
  }

  // Merge queried output with configured accounts (preserving disabled accounts without querying them).
  if (configuredList.length > 0) {
    const queriedMap = new Map(queriedAccounts.map(a => [a.alias.toLowerCase(), a]))
    for (const item of configuredList) {
      const key = item.alias.toLowerCase()
      const prev = previous?.accounts.find(a => a.alias.toLowerCase() === key)
      if (!item.enabled) {
        result.accounts.push({
          alias: item.alias,
          ...(item.label ? { label: item.label } : {}),
          email: item.email || prev?.email || '',
          enabled: false,
          driver: 'colabx',
          balance: null,
          rate: null,
          active: null
        })
        continue
      }
      const live = queriedMap.get(key)
      result.accounts.push({
        alias: item.alias,
        ...(item.label ? { label: item.label } : {}),
        email: live?.email || item.email || prev?.email || '',
        enabled: true,
        driver: 'colabx',
        ...(live?.unauthenticated ? { unauthenticated: true } : {}),
        balance: live?.balance ?? null,
        rate: live?.rate ?? null,
        active: live?.active ?? null
      })
    }
  } else {
    result.accounts = queriedAccounts.map(account => {
      const meta = configuredMap.get(account.alias.toLowerCase())
      return {
        ...account,
        ...(meta?.label ? { label: meta.label } : {}),
        email: account.email || meta?.email || '',
        enabled: true,
        driver: 'colabx' as const
      }
    })
  }

  // colabx temporarily swaps a shared credential slot: keep enabled account reads sequential.
  for (const account of result.accounts) {
    if (account.enabled === false) continue
    const group: ColabData['sessionGroups'][number] = { alias: account.alias, sessions: [] }
    result.sessionGroups.push(group)
    // usage already queried the server for assignments. Avoid another credential
    // swap and network round-trip for accounts confirmed idle or not logged in.
    if (account.active === 0 || account.unauthenticated) continue
    const prevSessions = (previous?.sessionGroups.find(g => g.alias === group.alias)?.sessions ?? []).filter(s => !s.inferred)
    try {
      const timeoutMs = Math.min(COLAB_STATUS_TIMEOUT_MS, deadline - Date.now())
      if (timeoutMs <= 0 || signal?.aborted) throw new Error('会话读取已结束，可稍后刷新')
      try {
        group.sessions = parseSessions(await run(config.pythonCommand, [config.colabxPath, 'run', account.alias, 'status'], { timeoutMs, signal }), account.alias)
        if (group.sessions.length === 0 && account.active !== 0) throw new Error('状态列表中没有跟踪到会话')
      } catch (statusError) {
        const remaining = Math.min(COLAB_SESSIONS_FALLBACK_TIMEOUT_MS, deadline - Date.now())
        if (remaining <= 0 || signal?.aborted) throw statusError
        const basic = parseSessions(await run(config.pythonCommand, [config.colabxPath, 'run', account.alias, 'sessions'], { timeoutMs: remaining, signal }), account.alias)
        if (basic.length === 0 && account.active !== 0) throw statusError
        // Preserve last known status/running filename for matching endpoints when status probe timed out.
        group.sessions = basic.map(s => {
          const prevMatch = prevSessions.find(p => p.endpoint && p.endpoint === s.endpoint)
          const inferredStatus = s.status || prevMatch?.status || (account.rate !== null && account.rate > 0 ? 'RUNNING' : 'ACTIVE')
          return {
            ...s,
            status: inferredStatus,
            ...(s.running ? {} : prevMatch?.running ? { running: prevMatch.running } : {})
          }
        })
      }
    } catch (error) {
      if (prevSessions.length > 0 && account.active !== 0) {
        // Stale-while-revalidate: keep the last known real session cards instead of wiping them to empty.
        group.sessions = prevSessions.map(s => ({ ...s, stale: true }))
        group.error = shortError(error)
      } else if (account.active !== null && account.active > 0) {
        // Usage confirmed active instances even though detail query failed: show a consistent fallback card.
        group.sessions = [inferredSessionFromUsage(account)]
        group.error = shortError(error)
      } else {
        group.error = shortError(error)
      }
    }
  }
  if (result.error && result.accounts.length === 0 && previous?.accounts.length) {
    return { ...previous, stale: true, error: result.error }
  }
  return { ...result, fetchedAt: Date.now(), stale: false }
}

/** Google Drive is rate-limited: query the quota at most every 10 minutes, and back off on 429/403. */
export const QUOTA_MIN_INTERVAL_MS = 10 * 60_000
export const QUOTA_RATE_LIMIT_COOLDOWN_MS = 15 * 60_000
export const QUOTA_ERROR_COOLDOWN_MS = 60_000
export const LIBRARY_MIN_INTERVAL_MS = 5 * 60_000
export const LIBRARY_RATE_LIMIT_COOLDOWN_MS = 10 * 60_000
export const SNAPSHOT_MIN_REFRESH_MS = 2 * 60_000
const isRateLimited = (text?: string) => /限流|rate.?limit|quota exceeded|too many requests|\b429\b/i.test(text ?? '')

export async function readQuota(run: CommandRunner, options: { previous?: DriveQuota; signal?: AbortSignal; delay?: RetryDelay; attempts?: number; gdrivePath?: string; now?: () => number } = {}): Promise<DriveQuota> {
  if (!options.gdrivePath) {
    return { status: 'unconfigured', used: null, limit: null, driveUsed: null, trashUsed: null, account: '',
      error: '未配置 gdrive 可执行文件路径，已跳过账号总存储配额。' }
  }
  const now = options.now ?? Date.now
  const previous = options.previous
  const started = now()
  if (previous?.retryAfter && started < previous.retryAfter) return previous
  if (previous?.status === 'ready' && previous.used !== null && !previous.stale && previous.fetchedAt && started - previous.fetchedAt < QUOTA_MIN_INTERVAL_MS) return previous
  let failed = quotaFailure('配额暂不可用')
  const maxAttempts = Math.min(3, options.attempts ?? 1)
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (options.signal?.aborted) break
    try {
      const value = parseQuota(await run(options.gdrivePath, ['readonly', 'quota', '--json'], { timeoutMs: 8000, signal: options.signal }))
      return { ...value, fetchedAt: now(), stale: false }
    } catch (error) {
      failed = quotaFailure(error)
      if (failed.status === 'login' || isRateLimited(failed.error)) break
      const transient = /超时|timeout|ECONN|temporar|503|502|network|connection|unavailable/i.test(failed.error ?? '')
      if (!transient || attempt >= maxAttempts - 1 || options.signal?.aborted) break
      try { await (options.delay ?? delay)(1500, options.signal) } catch { break }
    }
  }
  // Rate-limit or other failures wait out a cooldown before the next Drive query.
  const retryAfter = now() + (isRateLimited(failed.error) ? QUOTA_RATE_LIMIT_COOLDOWN_MS : QUOTA_ERROR_COOLDOWN_MS)
  if (previous?.status === 'ready' && previous.used !== null) {
    return { ...previous, stale: true, error: failed.error, retryAfter }
  }
  return { ...failed, retryAfter }
}

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  let index = 0
  const result: R[] = []
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) { const at = index++; result[at] = await work(items[at]) }
  }))
  return result
}
export async function readLibrary(run: CommandRunner, signal?: AbortSignal, previous?: DriveData, config: Config = DEFAULT_CONFIG, throttle: { now?: () => number } = {}): Promise<Omit<DriveData, 'quota'>> {
  const meta = {
    folder: config.driveFolderName,
    folderUrl: config.driveFolderId ? `https://drive.google.com/drive/folders/${encodeURIComponent(config.driveFolderId)}` : undefined,
    shareNote: config.shareNote || undefined
  }
  if (!config.driveFolderId) {
    return { ...meta, account: '', entries: [], listedBytes: 0, sizePartial: false, hasMore: false, folders: [],
      error: `未配置 Google Drive 文件夹 ID：${NEEDS_SETTING}` }
  }
  const now = throttle.now ?? Date.now
  const started = now()
  const reusable = previous && previous.folderUrl === meta.folderUrl ? previous : undefined
  if (reusable) {
    if (reusable.retryAfter && started < reusable.retryAfter) return reusable
    if (!reusable.stale && !reusable.error && reusable.fetchedAt && started - reusable.fetchedAt < LIBRARY_MIN_INTERVAL_MS) return reusable
  }
  try {
    const orca = resolveOrcaCommand(config.orcaCommand)
    const root = parseDriveList(await run(orca, ['drive', 'list', config.driveFolderId, '--limit', '50', '--json'], { timeoutMs: 10000, signal }))
    const wanted = new Set(config.driveSubfolders)
    const targets = root.entries.filter(entry => entry.kind === 'folder' && wanted.has(entry.name))
    const folders = await mapLimit(targets, 2, async (entry): Promise<DriveFolderUsage> => {
      try {
        const listing = parseDriveList(await run(orca, ['drive', 'list', entry.id, '--limit', '50', '--json'], { timeoutMs: 8000, signal }))
        return { id: entry.id, name: entry.name, files: listing.entries.filter(e => e.kind !== 'folder').length,
          bytes: listing.listedBytes, partial: listing.sizePartial || listing.entries.length >= 50,
          fetchedAt: now(), stale: false }
      } catch (error) {
        const older = reusable?.folders?.find(folder => folder.id === entry.id)
        return { ...(older ?? { id: entry.id, name: entry.name, files: 0, bytes: 0 }), partial: true,
          stale: Boolean(older), error: shortError(error) }
      }
    })
    const tracked = new Set(targets.map(folder => folder.id))
    const sizePartial = root.hasMore || root.entries.length >= 50 || root.entries.some(e => e.kind === 'folder' ? !tracked.has(e.id) : e.bytes === null)
      || folders.some(f => f.partial)
    const limited = folders.some(f => f.error && isRateLimited(f.error))
    return { ...root, ...meta, folders, libraryBytes: root.listedBytes + folders.reduce((sum, f) => sum + f.bytes, 0), sizePartial,
      fetchedAt: now(), stale: folders.some(f => f.stale), ...(limited ? { retryAfter: now() + LIBRARY_RATE_LIMIT_COOLDOWN_MS } : {}) }
  } catch (error) {
    const message = shortError(error)
    const retryAfter = now() + (isRateLimited(message) ? LIBRARY_RATE_LIMIT_COOLDOWN_MS : QUOTA_ERROR_COOLDOWN_MS)
    return reusable ? { ...reusable, ...meta, stale: true, error: message, retryAfter }
      : { ...meta, account: '', entries: [], listedBytes: 0, sizePartial: true, hasMore: false, folders: [], error: message, retryAfter }
  }
}

export async function initDriveSubfolders(run: CommandRunner, config: Config, signal?: AbortSignal): Promise<{ created: string[]; existing: string[]; failed: { name: string; error: string }[] }> {
  if (!config.driveFolderId) throw new Error('尚未配置 Google Drive 文件夹 ID，请先在 Orca 设置中填写。')
  const desired = config.driveSubfolders.filter(Boolean)
  if (!desired.length) throw new Error('未配置要创建的子文件夹列表（driveSubfolders）。')
  const orca = resolveOrcaCommand(config.orcaCommand)
  const listing = parseDriveList(await run(orca, ['drive', 'list', config.driveFolderId, '--limit', '50', '--json'], { timeoutMs: 10000, signal }))
  const existingNames = new Set(listing.entries.filter(e => e.kind === 'folder').map(e => e.name.toLowerCase()))
  const created: string[] = []
  const existing: string[] = []
  const failed: { name: string; error: string }[] = []
  for (const name of desired) {
    if (existingNames.has(name.toLowerCase())) {
      existing.push(name)
      continue
    }
    try {
      await run(orca, ['drive', 'mkdir', name, '--in', config.driveFolderId, '--json'], { timeoutMs: 10000, signal })
      created.push(name)
    } catch (error) {
      failed.push({ name, error: shortError(error) })
    }
  }
  return { created, existing, failed }
}

async function getDrive(sources: SnapshotSources, signal?: AbortSignal, previous?: DriveData, config: Config = DEFAULT_CONFIG): Promise<DriveData> {
  const now = sources.now ?? Date.now
  const [listing, quota] = await Promise.all([
    readLibrary(sources.run, signal, previous, config, { now }),
    readQuota(sources.run, { signal, previous: previous?.quota, delay: sources.delay, gdrivePath: config.gdrivePath, now })
  ])
  return { ...listing, quota }
}

function effectiveLocalRoots(config: Config): LocalRootConfig[] {
  if (config.localRoots.length) return config.localRoots
  if (config.localRoot) return [{ path: config.localRoot, label: folderLabel(config.localRoot), enabled: true }]
  return []
}

function unconfiguredLocal(error: string, recentLimit: number): Snapshot['local'] {
  return {
    root: '',
    roots: [],
    folders: [],
    folderCount: 0,
    recent: [],
    recentLimit,
    pickerSupported: isFolderPickerSupported(),
    scannedProjects: 0,
    limited: false,
    error
  }
}

export async function collectSnapshot(sources: SnapshotSources = { run: runCommand, local: readLocal }, signal?: AbortSignal, previous?: Snapshot | null): Promise<Snapshot> {
  const config = sources.config ?? DEFAULT_CONFIG
  const roots = effectiveLocalRoots(config)
  const local = roots.length
    ? readLocalRoots(roots, {
      signal,
      limit: config.recentLimit,
      scanner: sources.local,
      ...(config.localProjects.length ? { projects: config.localProjects } : {})
    })
      .then(data => ({ ...data, pickerSupported: isFolderPickerSupported(), fetchedAt: Date.now(), stale: false }))
      .catch(error => previous?.local.root === config.localRoot
        ? { ...previous.local, recentLimit: config.recentLimit, pickerSupported: isFolderPickerSupported(), stale: true, error: shortError(error) }
        : { ...unconfiguredLocal(shortError(error), config.recentLimit), root: config.localRoot })
    : Promise.resolve({ ...unconfiguredLocal(`未配置本地工作区路径：${NEEDS_SETTING}`, config.recentLimit), fetchedAt: Date.now(), stale: false })
  const [colab, drive, localData] = await Promise.all([
    getColab(sources.run, signal, previous?.colab, config), getDrive(sources, signal, previous?.drive, config), local
  ])
  return { fetchedAt: Date.now(), colab, drive, local: localData }
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function shSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function formatLoginCommand(pythonCommand: string, colabxPath: string, alias: string): string {
  return `${pythonCommand} "${colabxPath}" login ${alias}`
}

/** Launches an interactive OS terminal so the user can complete Google OAuth in colabx.py. */
export function launchColabLogin(config: Config, alias: string): LoginLaunchResult {
  const trimmed = alias.trim()
  if (!isValidAlias(trimmed)) throw new Error('账号别名仅支持字母、数字、点、下划线和连字符（1-64位）。')
  const colabx = config.colabxPath || (existsSync(bundledColabxPath()) ? bundledColabxPath() : '')
  if (!colabx) throw new Error('未找到 colabx.py 路径，请先配置 colabxPath。')
  const python = config.pythonCommand || 'python'
  const command = formatLoginCommand(python, colabx, trimmed)

  try {
    if (process.platform === 'win32') {
      const psCmd = `& ${psSingleQuote(python)} '-B' ${psSingleQuote(colabx)} 'login' ${psSingleQuote(trimmed)}`
      const child = spawn('cmd.exe', [
        '/d', '/c', 'start', `Colab Login - ${trimmed}`,
        'powershell.exe', '-NoExit', '-NoProfile', '-Command', psCmd
      ], { detached: true, stdio: 'ignore', windowsHide: true })
      child.on('error', () => undefined)
      child.unref()
      return {
        launched: true,
        command,
        note: `已打开终端窗口执行 ${trimmed} 授权登录；请在浏览器完成授权并粘贴授权码，完成后点面板「刷新」。`
      }
    }
    if (process.platform === 'darwin') {
      const script = `tell application "Terminal" to do script "${`${shSingleQuote(python)} -B ${shSingleQuote(colabx)} login ${shSingleQuote(trimmed)}`.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
      const child = spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' })
      child.on('error', () => undefined)
      child.unref()
      return {
        launched: true,
        command,
        note: `已在 macOS 终端启动 ${trimmed} 授权登录，完成后回到面板点击「刷新」。`
      }
    }
    return {
      launched: false,
      command,
      note: '请在终端中执行下方命令完成交互式 OAuth 授权，完成后点击「刷新」。'
    }
  } catch {
    return {
      launched: false,
      command,
      note: '未能自动弹出终端，请复制下方命令到终端执行完成授权。'
    }
  }
}

export async function runDoctor(config: Config, run: CommandRunner = runCommand, signal?: AbortSignal): Promise<DoctorReport> {
  const bundled = bundledColabxPath()
  const colabx = config.colabxPath || (existsSync(bundled) ? bundled : '')
  const orcaCmd = resolveOrcaCommand(config.orcaCommand)
  const checks: DoctorCheck[] = []

  const checkPython = run(config.pythonCommand, ['--version'], { timeoutMs: 4000, signal })
    .then(out => ({ ok: true, detail: out.trim() || config.pythonCommand }))
    .catch(err => ({ ok: false, detail: shortError(err) }))

  const checkKeyring = run(config.pythonCommand, ['-B', '-c', 'import keyring; print("ok")'], { timeoutMs: 4000, signal })
    .then(() => ({ ok: true, detail: '已安装 keyring（系统凭据库可用）' }))
    .catch(() => ({ ok: false, detail: '未检测到 keyring' }))

  const checkColabCli = run(config.pythonCommand, ['-B', '-c', 'import shutil; p=shutil.which("colab"); print(p or "")'], { timeoutMs: 4000, signal })
    .then(out => {
      const found = out.trim()
      if (found) return { ok: true, detail: '已安装 google-colab-cli' }
      return run('colab', ['version'], { timeoutMs: 4000, signal })
        .then(v => ({ ok: true, detail: `已安装 (${v.trim().slice(0, 40)})` }))
        .catch(() => ({ ok: false, detail: '未检测到 colab CLI' }))
    })
    .catch(() => ({ ok: false, detail: '未检测到 colab CLI' }))

  const checkOrca = run(orcaCmd, ['--version'], { timeoutMs: 4000, signal })
    .then(out => ({ ok: true, detail: `Orca CLI ${out.trim().slice(0, 30)}` }))
    .catch(err => ({ ok: false, detail: shortError(err) }))

  const [py, kr, cli, orcaRes] = await Promise.all([checkPython, checkKeyring, checkColabCli, checkOrca])

  checks.push({
    id: 'python',
    label: 'Python 环境',
    ok: py.ok,
    detail: py.detail,
    ...(!py.ok ? { hint: '安装 Python 3.10+ 并在插件设置确认 pythonCommand。' } : {})
  })
  checks.push({
    id: 'colab-cli',
    label: 'google-colab-cli & keyring',
    ok: cli.ok && kr.ok,
    detail: cli.ok && kr.ok ? `${cli.detail} · ${kr.detail}` : `${cli.ok ? 'colab 已就绪' : cli.detail}；${kr.ok ? 'keyring 已就绪' : kr.detail}`,
    ...(!(cli.ok && kr.ok) ? { hint: 'pip install google-colab-cli keyring' } : {})
  })
  checks.push({
    id: 'colabx',
    label: 'Colab 账号与脚本',
    ok: Boolean(colabx && existsSync(colabx)),
    detail: config.colabxPath
      ? (existsSync(config.colabxPath) ? '已配置 colabx.py' : '配置的 colabx.py 路径不存在')
      : (existsSync(bundled) ? '未填写路径（添加账号时可一键启用内置 tools/colabx.py）' : '未配置 colabx.py'),
    ...(!config.colabxPath ? { hint: '在 Colab 卡片展开「账号管理」→「+ 添加新账号」即可自动启用内置脚本。' } : {})
  })

  const configuredAccounts = mergeConfiguredAccounts(config)
  const enabledAccounts = configuredAccounts.filter(a => a.enabled)
  checks.push({
    id: 'accounts',
    label: '已启用 Colab 账号',
    ok: configuredAccounts.length === 0 ? Boolean(config.colabxPath) : enabledAccounts.length > 0,
    detail: configuredAccounts.length === 0
      ? (config.colabxPath ? '自动发现 colabx 已登录账号' : '尚未添加账号')
      : `${enabledAccounts.length} 个已启用 / 共 ${configuredAccounts.length} 个账号`,
    ...(configuredAccounts.length > 0 && enabledAccounts.length === 0 ? { hint: '请在账号管理打开至少一个账号右侧开关。' } : {})
  })

  checks.push({
    id: 'drive',
    label: 'Google Drive 模型库',
    ok: Boolean(config.driveFolderId) && orcaRes.ok,
    detail: config.driveFolderId
      ? (orcaRes.ok ? `已绑定「${config.driveFolderName}」(${orcaRes.detail})` : `已填文件夹 ID，但 ${orcaRes.detail}`)
      : '未配置 Google Drive 文件夹 ID',
    ...(!config.driveFolderId ? { hint: '在 Orca 设置填入 Drive 文件夹 ID（地址栏 folders/ 后字符串）。' } : {})
  })

  checks.push({
    id: 'gdrive',
    label: 'gdrive CLI（配额/大模型上传）',
    ok: Boolean(config.gdrivePath && existsSync(config.gdrivePath)),
    optional: true,
    detail: config.gdrivePath
      ? (existsSync(config.gdrivePath) ? '已配置 gdrive，支持总配额与大体积模型上传' : '配置的 gdrive 路径不存在')
      : '可选未配置（超过 500 KB 的大模型上传推荐配置 gdrive）'
  })

  const roots = effectiveLocalRoots(config)
  const enabledRoots = roots.filter(r => r.enabled)
  checks.push({
    id: 'local',
    label: '本地产出物目录',
    ok: enabledRoots.length > 0,
    detail: enabledRoots.length > 0
      ? `已启用 ${enabledRoots.length} 个目录 / 共 ${roots.length} 个（展示上限 ${config.recentLimit} 条）`
      : '尚未配置或启用本地产出文件夹',
    ...(enabledRoots.length === 0 ? { hint: '在面板下方「本地工作区」点「选择文件夹」添加。' } : {})
  })

  const skillsStatus = getInstalledSkillsStatus()
  checks.push({
    id: 'skills',
    label: '配套 Agent Skills',
    ok: skillsStatus.allInstalled,
    optional: true,
    detail: skillsStatus.allInstalled
      ? `已安装 ${skillsStatus.skills.length} 个配套 Skills 到 ${skillsStatus.targetDir}`
      : '尚未同步到本机 Agent Skills 目录（可在下方一键安装，配合内置 MCP 使用）'
  })

  const requiredReady = checks.filter(c => !c.optional).every(c => c.ok)
  return {
    checkedAt: Date.now(),
    ready: requiredReady,
    checks,
    skillsStatus,
    coworkCliPath: bundledCoworkCliPath(),
    bundledColabxPath: bundled,
    runtimeConfigPath: runtimeConfigFilePath()
  }
}

let service: ReturnType<typeof createSnapshotService> | undefined
let settingsSubscription: { dispose(): void } | undefined
let settingsTimer: ReturnType<typeof setTimeout> | undefined
let lastSnapshot: Snapshot | null = null
let suppressSettingsChangeUntil = 0
const SETTINGS_SETTLE_MS = 400

/**
 * Reads the configured settings. Right after a worker starts (for example after a plugin update)
 * Orca can briefly answer with defaults or fail the call; retry before trusting an empty config so a
 * good cached snapshot is not overwritten with "未配置". A thrown error lets the service keep the
 * previous snapshot instead of saving an empty one.
 */
export async function readConfig(orca: Pick<OrcaWorkerApi, 'settings'>, retries = 4): Promise<Config> {
  let last: Config | null = null
  let lastError: unknown
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const config = parseConfig(await orca.settings.get())
      if (hasAnyConfiguredSource(config)) return config
      last = config
    } catch (error) { lastError = error }
    if (attempt < retries - 1) await delay(150 * (attempt + 1))
  }
  if (last) return last
  throw lastError instanceof Error ? lastError : new Error('无法读取插件设置')
}

export function userCacheDir(): string {
  const base = process.platform === 'win32'
    ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches')
      : process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  return join(base, 'google-colab-cowork')
}

/**
 * The cache lives in the user's cache folder, never inside the plugin folder:
 * an installed plugin's folder is content-verified and must stay unchanged,
 * so writing there would make Orca refuse to serve the panel.
 */
export function cacheFilePath(): string {
  return join(userCacheDir(), 'cache.json')
}

/**
 * Non-secret operational mirror shared with the bundled MCP server (tools/mcp-server.mjs)
 * and CLI helper (tools/cowork.py) so Orca agents always respect the plugin's enabled
 * accounts, Drive model library folder, and multi-folder local workspace without writing
 * inside the plugin directory.
 */
export function runtimeConfigFilePath(): string {
  return join(userCacheDir(), 'runtime-config.json')
}

/**
 * Lightweight panel UI state (collapsible open/closed flags & active filter) kept in the user
 * cache folder so switching away from the sidebar panel and back never resets expanded sections.
 */
export function uiStateFilePath(): string {
  return join(userCacheDir(), 'ui-state.json')
}

const VALID_RECENT_KINDS = new Set<string>(['all', 'video', 'audio', 'image', 'record', 'document'])

export function sanitizeUiState(value: unknown): PanelUiState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const openRaw = raw.open
  if (!openRaw || typeof openRaw !== 'object' || Array.isArray(openRaw)) return null
  const o = openRaw as Record<string, unknown>
  const kind = typeof raw.recentKind === 'string' && VALID_RECENT_KINDS.has(raw.recentKind)
    ? raw.recentKind as ('all' | RecentKind)
    : undefined
  return {
    open: {
      colab: o.colab === true,
      drive: o.drive === true,
      recent: o.recent === true,
      local: o.local === true,
      guide: o.guide === true
    },
    ...(typeof raw.guideTouched === 'boolean' ? { guideTouched: raw.guideTouched } : {}),
    ...(kind ? { recentKind: kind } : {}),
    ...(typeof raw.showAll === 'boolean' ? { showAll: raw.showAll } : {})
  }
}

let uiStateWriteSerial = 0
export async function readUiState(targetPath = uiStateFilePath()): Promise<PanelUiState | null> {
  try {
    const raw = JSON.parse(await readFile(targetPath, 'utf8'))
    return sanitizeUiState(raw?.state ?? raw)
  } catch {
    return null
  }
}

export async function writeUiState(input: unknown, targetPath = uiStateFilePath()): Promise<PanelUiState> {
  const clean = sanitizeUiState(input)
  if (!clean) throw new Error('界面状态格式无效')
  const content = JSON.stringify({ version: 1, updatedAt: Date.now(), state: clean })
  await mkdir(dirname(targetPath), { recursive: true })
  const temporary = `${targetPath}.${process.pid}-${Date.now()}-${++uiStateWriteSerial}.tmp`
  try {
    const file = await open(temporary, 'wx', 0o600)
    try { await file.writeFile(content, 'utf8'); await file.sync() } finally { await file.close() }
    await rename(temporary, targetPath)
  } finally {
    await unlink(temporary).catch(() => undefined)
  }
  return clean
}

let runtimeWriteSerial = 0
export async function writeRuntimeConfig(config: Config, targetPath = runtimeConfigFilePath()): Promise<void> {
  const accounts = mergeConfiguredAccounts(config)
  const roots = effectiveLocalRoots(config)
  const payload = {
    version: 1,
    updatedAt: Date.now(),
    pluginRoot: pluginRootDir(),
    bundledColabxPath: bundledColabxPath(),
    colabxPath: config.colabxPath || (existsSync(bundledColabxPath()) ? bundledColabxPath() : ''),
    pythonCommand: config.pythonCommand,
    accounts,
    enabledAccounts: accounts.filter(a => a.enabled).map(a => a.alias),
    orcaCommand: resolveOrcaCommand(config.orcaCommand),
    gdrivePath: config.gdrivePath,
    driveFolderId: config.driveFolderId,
    driveFolderName: config.driveFolderName,
    driveSubfolders: config.driveSubfolders,
    localRoots: roots,
    enabledLocalRoots: roots.filter(r => r.enabled).map(r => r.path),
    localProjects: config.localProjects,
    recentLimit: config.recentLimit
  }
  const content = JSON.stringify(payload, null, 2)
  await mkdir(dirname(targetPath), { recursive: true })
  const temporary = `${targetPath}.${process.pid}-${Date.now()}-${++runtimeWriteSerial}.tmp`
  try {
    const file = await open(temporary, 'wx', 0o600)
    try { await file.writeFile(content, 'utf8'); await file.sync() } finally { await file.close() }
    await rename(temporary, targetPath)
  } finally {
    await unlink(temporary).catch(() => undefined)
  }
}

/** Build the editable account list, preserving auto-discovered accounts when transitioning to managed mode. */
export function seedManagedAccounts(config: Config, snapshot: Snapshot | null): ConfiguredColabAccount[] {
  const merged = mergeConfiguredAccounts(config)
  if (merged.length > 0) return merged.map(a => ({ ...a }))
  const fromSnap = snapshot?.colab.accounts ?? []
  return fromSnap
    .filter(a => isValidAlias(a.alias))
    .map(a => ({
      alias: a.alias,
      ...(a.label ? { label: a.label } : {}),
      ...(a.email ? { email: a.email } : {}),
      enabled: a.enabled !== false,
      driver: 'colabx' as const
    }))
}

/** Strip any undefined-valued properties so every worker response is strict JSON. */
function plainJson<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T
}

async function applySettingsMutation(orca: OrcaWorkerApi, mutate: (config: Config) => Promise<void>): Promise<Snapshot> {
  const config = await readConfig(orca, 2)
  suppressSettingsChangeUntil = Date.now() + 1200
  if (settingsTimer) { clearTimeout(settingsTimer); settingsTimer = undefined }
  await mutate(config)
  const freshConfig = parseConfig(await orca.settings.get())
  await writeRuntimeConfig(freshConfig).catch(() => undefined)
  return service!.get(true)
}

export default function activate(orca: OrcaWorkerApi): void {
  lastSnapshot = null
  suppressSettingsChangeUntil = 0
  service = createSnapshotService({
    cache: fileSnapshotCache(cacheFilePath()),
    refresh: async (previous, signal) => {
      const config = await readConfig(orca)
      await writeRuntimeConfig(config).catch(() => undefined)
      const snap = await collectSnapshot({ run: runCommand, local: readLocal, config }, signal, previous)
      lastSnapshot = snap
      return snap
    },
    post: snapshot => {
      lastSnapshot = snapshot
      orca.panels.post('snapshot.updated', snapshot)
    },
    minRefreshMs: SNAPSHOT_MIN_REFRESH_MS
  })

  // Seed runtime-config.json on startup so MCP / CLI tools work even before opening the panel.
  void readConfig(orca, 2).then(cfg => writeRuntimeConfig(cfg)).catch(() => undefined)

  orca.panels.handle('snapshot.get', async input => {
    const snap = await service!.get(Boolean(input?.force))
    lastSnapshot = snap
    return snap
  })

  // Preview reads are chunked to stay inside the panel request size limit and only ever
  // touch media files inside enabled configured local roots.
  const allowedLocalRoots = async () => {
    const config = await readConfig(orca, 2)
    return effectiveLocalRoots(config).filter(r => r.enabled).map(r => r.path)
  }
  orca.panels.handle('preview.read', async input => readPreviewChunk(await allowedLocalRoots(), input?.path, input?.offset))
  orca.panels.handle('preview.open', async input => openMediaFile(await allowedLocalRoots(), input?.path))

  // Feature 1: Per-account enable/disable toggle persisted in settings.json
  orca.panels.handle('colab.toggleAccount', async input => {
    const alias = typeof input?.alias === 'string' ? input.alias.trim() : ''
    if (!isValidAlias(alias)) throw new Error('无效的 Colab 账号别名')
    const enabled = Boolean(input?.enabled)
    return applySettingsMutation(orca, async config => {
      const list = seedManagedAccounts(config, lastSnapshot)
      const existing = list.find(a => a.alias.toLowerCase() === alias.toLowerCase())
      if (existing) {
        existing.enabled = enabled
      } else {
        const fromSnap = lastSnapshot?.colab.accounts.find(a => a.alias.toLowerCase() === alias.toLowerCase())
        list.push({
          alias,
          ...(fromSnap?.label ? { label: fromSnap.label } : {}),
          ...(fromSnap?.email ? { email: fromSnap.email } : {}),
          enabled,
          driver: 'colabx'
        })
      }
      await orca.settings.set('colabAccountsConfig', serializeColabAccountsConfig(list))
    })
  })

  // Feature 2: Add new Colab account (with duplicate guard, zero-config bundled colabx auto-fill, optional login launch)
  orca.panels.handle('colab.addAccount', async input => {
    const raw = input && typeof input === 'object' ? input : ({} as { alias?: unknown; label?: unknown; email?: unknown; colabxPath?: unknown; useBundledColabx?: unknown; startLogin?: unknown })
    const alias = typeof raw.alias === 'string' ? raw.alias.trim() : ''
    if (!isValidAlias(alias)) throw new Error('账号别名仅支持字母、数字、点、下划线和连字符（1–64 位），例如 acc1、pro1。')
    const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 64) : ''
    const email = typeof raw.email === 'string' ? raw.email.trim().slice(0, 128) : ''
    const customColabx = typeof raw.colabxPath === 'string' ? raw.colabxPath.trim() : ''
    let login: LoginLaunchResult | undefined

    const snapshot = await applySettingsMutation(orca, async config => {
      const list = seedManagedAccounts(config, lastSnapshot)
      if (list.some(a => a.alias.toLowerCase() === alias.toLowerCase())) {
        throw new Error(`账号别名「${alias}」已存在，请更换其他别名。`)
      }
      if (!config.colabxPath) {
        if (customColabx) {
          await orca.settings.set('colabxPath', customColabx)
        } else if (raw.useBundledColabx !== false && existsSync(bundledColabxPath())) {
          await orca.settings.set('colabxPath', bundledColabxPath())
        } else {
          throw new Error('未配置 colabx.py 路径：请填写 colabx.py 完整路径，或启用插件内置 tools/colabx.py。')
        }
      }
      list.push({
        alias,
        ...(label ? { label } : {}),
        ...(email ? { email } : {}),
        enabled: true,
        driver: 'colabx'
      })
      await orca.settings.set('colabAccountsConfig', serializeColabAccountsConfig(list))
      if (raw.startLogin) {
        const updatedConfig = parseConfig(await orca.settings.get())
        login = launchColabLogin(updatedConfig, alias)
      }
    })
    return plainJson({ snapshot, ...(login ? { login } : {}) })
  })

  orca.panels.handle('colab.removeAccount', async input => {
    const alias = typeof input?.alias === 'string' ? input.alias.trim() : ''
    if (!alias) throw new Error('请指定要移除的账号别名')
    return applySettingsMutation(orca, async config => {
      const list = seedManagedAccounts(config, lastSnapshot).filter(a => a.alias.toLowerCase() !== alias.toLowerCase())
      await orca.settings.set('colabAccountsConfig', serializeColabAccountsConfig(list))
      if (config.colabAccounts.some(a => a.toLowerCase() === alias.toLowerCase())) {
        const remaining = config.colabAccounts.filter(a => a.toLowerCase() !== alias.toLowerCase())
        await orca.settings.set('colabAccounts', remaining.join(','))
      }
    })
  })

  orca.panels.handle('colab.login', async input => {
    const alias = typeof input?.alias === 'string' ? input.alias.trim() : ''
    const config = await readConfig(orca, 2)
    return plainJson(launchColabLogin(config, alias))
  })

  // Feature 3: Native multi-folder picker + multi-root local workspace management
  orca.panels.handle('local.pickFolders', async (_input, context) => plainJson(await pickFolders({ signal: context.signal })))

  orca.panels.handle('local.addRoots', async input => {
    const raw = input && typeof input === 'object' ? input : ({} as { paths?: unknown; label?: unknown })
    const rawPaths = Array.isArray(raw.paths) ? raw.paths : []
    const validPaths = rawPaths.filter((candidate): candidate is string => typeof candidate === 'string' && candidate.trim().length > 0).map(p => p.trim())
    if (!validPaths.length) throw new Error('请提供至少一个有效的本地目录路径。')
    const customLabel = typeof raw.label === 'string' ? raw.label.trim().slice(0, 64) : ''
    let added = 0, skipped = 0
    const snapshot = await applySettingsMutation(orca, async config => {
      const current = effectiveLocalRoots(config).map(r => ({ ...r }))
      const existingKeys = new Set(current.map(r => normalizePathKey(r.path)))
      for (const trimmed of validPaths) {
        const key = normalizePathKey(trimmed)
        if (!key || existingKeys.has(key)) { skipped++; continue }
        existingKeys.add(key)
        current.push({
          path: trimmed,
          label: validPaths.length === 1 && customLabel ? customLabel : folderLabel(trimmed),
          enabled: true
        })
        added++
      }
      if (added > 0) {
        await orca.settings.set('localRoots', serializeLocalRoots(current))
      }
    })
    return plainJson({ snapshot, added, skipped })
  })

  orca.panels.handle('local.toggleRoot', async input => {
    const targetPath = typeof input?.path === 'string' ? input.path.trim() : ''
    const key = normalizePathKey(targetPath)
    if (!key) throw new Error('无效的目录路径')
    const enabled = Boolean(input?.enabled)
    return applySettingsMutation(orca, async config => {
      const current = effectiveLocalRoots(config).map(r => ({ ...r }))
      const match = current.find(r => normalizePathKey(r.path) === key)
      if (!match) throw new Error('未找到对应的产出物目录')
      match.enabled = enabled
      await orca.settings.set('localRoots', serializeLocalRoots(current))
    })
  })

  orca.panels.handle('local.removeRoot', async input => {
    const targetPath = typeof input?.path === 'string' ? input.path.trim() : ''
    const key = normalizePathKey(targetPath)
    if (!key) throw new Error('无效的目录路径')
    return applySettingsMutation(orca, async config => {
      const current = effectiveLocalRoots(config).filter(r => normalizePathKey(r.path) !== key)
      await orca.settings.set('localRoots', serializeLocalRoots(current))
      // Keep legacy localRoot clean so removing the last folder does not revive it.
      if (config.localRoot && normalizePathKey(config.localRoot) === key) {
        await orca.settings.set('localRoot', current[0]?.path ?? '')
      }
    })
  })

  // Feature 4: Configurable recent output display limit
  orca.panels.handle('local.setRecentLimit', async input => {
    const nextLimit = clampRecentLimit(input?.limit, DEFAULT_CONFIG.recentLimit)
    return applySettingsMutation(orca, async () => {
      await orca.settings.set('recentLimit', nextLimit)
    })
  })

  // Feature 5: Drive subfolder initializer & environment doctor
  orca.panels.handle('drive.initSubfolders', async (_input, context) => {
    const config = await readConfig(orca, 2)
    const outcome = await initDriveSubfolders(runCommand, config, context.signal)
    if (outcome.created.length) {
      void service?.get(true).catch(() => undefined)
    }
    return plainJson(outcome)
  })

  orca.panels.handle('cowork.doctor', async (_input, context) => {
    const config = await readConfig(orca, 2)
    return plainJson(await runDoctor(config, runCommand, context.signal))
  })

  orca.panels.handle('cowork.installSkills', async () => plainJson(await installBundledSkills()))

  orca.panels.handle('ui.getState', async () => plainJson(await readUiState()))
  orca.panels.handle('ui.setState', async input => plainJson(await writeUiState(input)))

  // Palette commands
  orca.commands.register('colab-cowork.refresh', async () => {
    await service!.get(true)
    return 'Google Colab Cowork 已触发刷新'
  })
  orca.commands.register('colab-cowork.doctor', async (_args, context) => {
    const config = await readConfig(orca, 2)
    return runDoctor(config, runCommand, context.signal)
  })
  orca.commands.register('colab-cowork.installSkills', async () => {
    const res = await installBundledSkills()
    return `已安装配套 Skills（${res.installedNow.join(', ')}）到 ${res.targetDir}`
  })

  // Coalesce settings events and let them settle before refreshing: an update or restart can emit
  // a burst while the host is still loading the saved values.
  settingsSubscription = orca.settings.onDidChange(() => {
    if (Date.now() < suppressSettingsChangeUntil) return
    if (settingsTimer) clearTimeout(settingsTimer)
    settingsTimer = setTimeout(() => {
      settingsTimer = undefined
      void service?.get(true).catch(() => undefined)
    }, SETTINGS_SETTLE_MS)
  })
}

export async function deactivate(): Promise<void> {
  if (settingsTimer) { clearTimeout(settingsTimer); settingsTimer = undefined }
  settingsSubscription?.dispose()
  settingsSubscription = undefined
  await service?.stop()
  service = undefined
  lastSnapshot = null
  suppressSettingsChangeUntil = 0
}
