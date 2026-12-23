import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { RecentEntry, RecentKind, Snapshot } from './protocol'
import type { SnapshotCache } from './snapshot-service'
import { MAX_RECENT_LIMIT, MIN_RECENT_LIMIT } from './config'

const VERSION = 1
const MAX_BYTES = 1024 * 1024
const VALID_KINDS: RecentKind[] = ['video', 'audio', 'image', 'record', 'document']
let serial = 0
const record = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max = 240) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, '').slice(0, max) : ''
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
const date = (value: unknown) => number(value) ?? undefined
const freshness = (value: any) => ({ fetchedAt: date(value.fetchedAt), stale: value.stale === true })
const cachedError = (value: unknown): string | undefined => !value ? undefined : /限流|rate.?limit|quota exceeded/i.test(String(value))
  ? 'Google Drive 查询限流，请稍后刷新。' : /超时|timeout/i.test(String(value)) ? '读取超时，可稍后刷新。'
    : /登录|credentials|auth login/i.test(String(value)) ? '需要登录后刷新。'
      : /未配置/.test(String(value)) ? text(value, 220) : '上次同步未完成，请刷新重试。'
const sizeText = (value: unknown) => typeof value === 'string' && /^(?:\d+(?:\.\d+)?\s*(?:[KMGTPE]i?)?B|Unlimited)$/i.test(value) ? value : null

function sanitizeRecent(items: unknown, max: number): RecentEntry[] {
  if (!Array.isArray(items)) return []
  return items.filter(record)
    .filter((r: any) => VALID_KINDS.includes(r.kind))
    .slice(0, max)
    .map((r: any) => ({
      name: text(r.name, 240),
      directory: text(r.directory, 360),
      project: text(r.project, 160),
      kind: r.kind as RecentKind,
      mtime: number(r.mtime) ?? 0,
      bytes: number(r.bytes) ?? 0,
      ...(number(r.rootIndex) !== null ? { rootIndex: Math.floor(r.rootIndex) } : {}),
      ...(r.rootLabel ? { rootLabel: text(r.rootLabel, 64) } : {})
    }))
}

/** Explicit allowlist: no tokens, raw command output, environment, code or arbitrary keys. */
export function cacheSnapshot(value: any): Snapshot | null {
  if (!record(value) || number(value.fetchedAt) === null || !record(value.colab) || !record(value.drive) || !record(value.local)) return null
  const c = value.colab, d = value.drive, l = value.local, q = d.quota
  if (!Array.isArray(c.accounts) || !Array.isArray(c.sessionGroups) || !Array.isArray(d.entries)
    || !Array.isArray(l.folders) || !Array.isArray(l.recent) || !record(q)
    || !['ready', 'login', 'unavailable', 'unconfigured'].includes(q.status) || q.status === 'ready' && number(q.used) === null) return null
  const error = cachedError
  const usedDisplay = sizeText(q.display?.used)
  const rawLimit = number(l.recentLimit)
  const recentLimit = rawLimit !== null ? Math.max(MIN_RECENT_LIMIT, Math.min(MAX_RECENT_LIMIT, Math.round(rawLimit))) : undefined
  let recentByKind: Partial<Record<RecentKind, RecentEntry[]>> | undefined
  if (record(l.recentByKind)) {
    const out: Partial<Record<RecentKind, RecentEntry[]>> = {}
    for (const kind of VALID_KINDS) {
      if (Array.isArray(l.recentByKind[kind])) {
        out[kind] = sanitizeRecent(l.recentByKind[kind], 100).filter(item => item.kind === kind)
      }
    }
    if (Object.keys(out).length) recentByKind = out
  }
  return {
    fetchedAt: value.fetchedAt, generation: date(value.generation), cached: false, refreshing: false,
    colab: {
      ...freshness(c), error: error(c.error),
      ...(typeof c.configured === 'boolean' ? { configured: c.configured } : {}),
      ...(typeof c.canUseBundledColabx === 'boolean' ? { canUseBundledColabx: c.canUseBundledColabx } : {}),
      accounts: c.accounts.filter(record).slice(0, 30).map((a: any) => ({
        alias: text(a.alias, 64),
        ...(a.label ? { label: text(a.label, 64) } : {}),
        email: text(a.email, 128),
        enabled: a.enabled !== false,
        driver: 'colabx' as const,
        ...(a.unauthenticated === true ? { unauthenticated: true } : {}),
        balance: number(a.balance),
        rate: number(a.rate),
        active: number(a.active)
      })),
      sessionGroups: c.sessionGroups.filter(record).slice(0, 30).map((g: any) => ({ alias: text(g.alias, 64), error: error(g.error),
        sessions: (Array.isArray(g.sessions) ? g.sessions : []).filter(record).slice(0, 40).map((s: any) => ({
          account: text(s.account, 64), name: text(s.name, 160),
          endpoint: /^[\w.:-]{1,240}$/.test(s.endpoint ?? '') ? s.endpoint : '',
          hardware: text(s.hardware, 100), shape: text(s.shape, 100), variant: text(s.variant, 40),
          status: /^(?:BUSY|IDLE|RUNNING|PENDING|ACTIVE|UNKNOWN)$/.test(s.status ?? '') ? s.status : '',
          running: /^[^\s<>|:\\/()]{1,160}\.(?:py|ipynb|sh|bat|cmd)$/i.test(s.running ?? '') ? s.running : undefined,
          stale: s.stale === true,
          ...(s.inferred === true ? { inferred: true } : {}),
          ...(number(s.activeCount) !== null ? { activeCount: Math.floor(s.activeCount) } : {}),
          ...(number(s.rate) !== null ? { rate: s.rate } : {})
        })) }))
    },
    drive: {
      ...freshness(d), retryAfter: date(d.retryAfter), folder: text(d.folder, 128), account: text(d.account, 128),
      folderUrl: /^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]{1,120}$/.test(d.folderUrl ?? '') ? d.folderUrl : undefined,
      shareNote: d.shareNote ? text(d.shareNote, 200) : undefined,
      listedBytes: number(d.listedBytes) ?? 0, libraryBytes: number(d.libraryBytes) ?? undefined,
      sizePartial: Boolean(d.sizePartial), hasMore: Boolean(d.hasMore), error: error(d.error),
      entries: d.entries.filter(record).slice(0, 50).map((e: any) => ({ id: text(e.id, 160), name: text(e.name, 240),
        kind: text(e.kind, 160), modified: text(e.modified, 80), bytes: number(e.bytes) })),
      folders: (Array.isArray(d.folders) ? d.folders : []).filter(record).slice(0, 12).map((f: any) => ({
        ...freshness(f), id: text(f.id, 160), name: text(f.name, 128), bytes: number(f.bytes) ?? 0,
        files: number(f.files) ?? 0, partial: Boolean(f.partial), error: error(f.error)
      })),
      quota: { ...freshness(q), retryAfter: date(q.retryAfter), status: q.status, used: number(q.used), limit: number(q.limit),
        driveUsed: number(q.driveUsed), trashUsed: number(q.trashUsed), account: text(q.account, 128), error: error(q.error),
        display: usedDisplay ? { used: usedDisplay, limit: sizeText(q.display.limit), trash: sizeText(q.display.trash) } : undefined }
    },
    local: {
      ...freshness(l), root: text(l.root, 260), folderCount: number(l.folderCount) ?? 0,
      scannedProjects: number(l.scannedProjects) ?? 0, limited: Boolean(l.limited), error: error(l.error),
      warning: l.warning ? '部分目录暂不可读，已保留可用记录。' : undefined,
      ...(recentLimit !== undefined ? { recentLimit } : {}),
      ...(typeof l.pickerSupported === 'boolean' ? { pickerSupported: l.pickerSupported } : {}),
      ...(Array.isArray(l.roots) ? {
        roots: l.roots.filter(record).slice(0, 50).map((r: any) => ({
          path: text(r.path, 260),
          label: text(r.label, 64),
          enabled: r.enabled !== false,
          folderCount: number(r.folderCount) ?? 0,
          scannedProjects: number(r.scannedProjects) ?? 0,
          recentCount: number(r.recentCount) ?? 0,
          ...(r.limited ? { limited: true } : {}),
          ...(r.warning ? { warning: text(r.warning, 200) } : {}),
          ...(r.error ? { error: error(r.error) } : {})
        }))
      } : {}),
      folders: l.folders.filter(record).slice(0, 8).map((f: any) => ({
        name: text(f.name, 160),
        mtime: number(f.mtime) ?? 0,
        ...(f.rootLabel ? { rootLabel: text(f.rootLabel, 64) } : {})
      })),
      recent: sanitizeRecent(l.recent, MAX_RECENT_LIMIT),
      ...(recentByKind ? { recentByKind } : {})
    }
  }
}

export function fileSnapshotCache(path: string): SnapshotCache {
  return {
    async read() {
      try {
        const info = await stat(path)
        if (!info.isFile() || info.size > MAX_BYTES) return null
        const data = JSON.parse(await readFile(path, 'utf8'))
        return data.version === VERSION ? cacheSnapshot(data.snapshot) : null
      } catch { return null }
    },
    async write(snapshot) {
      const data = cacheSnapshot(snapshot)
      if (!data) throw new Error('缓存数据格式无效')
      const content = JSON.stringify({ version: VERSION, snapshot: data })
      if (Buffer.byteLength(content) > MAX_BYTES) throw new Error('缓存超过大小上限')
      await mkdir(dirname(path), { recursive: true })
      const temporary = `${path}.${process.pid}-${Date.now()}-${++serial}.tmp`
      try {
        const file = await open(temporary, 'wx', 0o600)
        try { await file.writeFile(content, 'utf8'); await file.sync() } finally { await file.close() }
        await rename(temporary, path)
      } finally { await unlink(temporary).catch(() => undefined) }
    }
  }
}
