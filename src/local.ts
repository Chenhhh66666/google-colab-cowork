import { opendir, stat } from 'node:fs/promises'
import { extname, join, relative, dirname } from 'node:path'
import type { LocalData, LocalEntry, LocalRootSummary, RecentEntry, RecentKind } from './protocol'
import { clampRecentLimit, DEFAULT_RECENT_LIMIT, folderLabel, type LocalRootConfig } from './config'

// Visit only top-level project folders (all, or the configured ones), never the whole disk.
const EXCLUDED = new Set(['node_modules', '.git', 'loras', 'lora', 'models', 'checkpoints', 'weights',
  'cache', 'caches', '__pycache__', 'venv', 'env', 'site-packages', 'tmp', 'temp', 'fonts', 'skills',
  'dist', 'build', 'backups', 'backup', 'archive', 'archives'])
const OMIT_FILES = /^(?:readme|backup|package(?:-lock)?|tsconfig|desktop|thumbs)(?:\.|$)/i
const KINDS: RecentKind[] = ['video', 'audio', 'image', 'record', 'document']
const TYPES: Record<string, RecentKind> = {}
for (const ext of ['mp4', 'mov', 'webm', 'mkv', 'avi']) TYPES[ext] = 'video'
for (const ext of ['wav', 'mp3', 'flac', 'm4a', 'ogg']) TYPES[ext] = 'audio'
for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif']) TYPES[ext] = 'image'
for (const ext of ['md', 'txt', 'json', 'csv', 'srt', 'ass', 'yaml', 'yml']) TYPES[ext] = 'record'
for (const ext of ['pdf', 'docx', 'pptx', 'xlsx']) TYPES[ext] = 'document'

export type ScanOptions = {
  signal?: AbortSignal
  projects?: readonly string[]
  maxDepth?: number
  maxDirectories?: number
  maxEntries?: number
  timeoutMs?: number
  limit?: number
  rootIndex?: number
  rootLabel?: string
}

function compareRecent(a: RecentEntry, b: RecentEntry): number {
  return b.mtime - a.mtime || b.bytes - a.bytes || a.name.localeCompare(b.name)
}

function insertBounded(list: RecentEntry[], entry: RecentEntry, max: number): void {
  list.push(entry)
  list.sort(compareRecent)
  if (list.length > max) list.length = max
}

export async function readLocal(root: string, options: ScanOptions = {}): Promise<LocalData> {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  options.signal?.addEventListener('abort', cancel, { once: true })
  if (options.signal?.aborted) cancel()
  const timeoutMs = options.timeoutMs ?? 2500
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // Also bound a filesystem call that is slow to resolve; the scanner closes its
    // directory handle as soon as the pending read returns and observes the abort.
    return await Promise.race([
      scanLocal(root, { ...options, timeoutMs, signal: controller.signal }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('本地读取超时，可稍后刷新')) }, timeoutMs + 250)
      })
    ])
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', cancel)
  }
}

async function scanLocal(root: string, options: ScanOptions): Promise<LocalData> {
  const limit = options.limit !== undefined ? Math.max(1, Math.floor(options.limit)) : DEFAULT_RECENT_LIMIT
  const perKindCap = Math.min(limit, 100)
  const label = options.rootLabel || folderLabel(root)
  const data: LocalData = {
    root,
    folders: [],
    folderCount: 0,
    recent: [],
    recentLimit: clampRecentLimit(limit, DEFAULT_RECENT_LIMIT),
    scannedProjects: 0,
    limited: false
  }
  const byKind: Record<RecentKind, RecentEntry[]> = { video: [], audio: [], image: [], record: [], document: [] }
  const deadline = Date.now() + (options.timeoutMs ?? 2500)
  const maxDirectories = options.maxDirectories ?? Math.max(120, Math.min(360, limit * 2))
  const maxEntries = options.maxEntries ?? Math.max(2500, Math.min(10000, limit * 40))
  const maxDepth = options.maxDepth ?? 6
  const wanted = options.projects?.length ? new Set(options.projects) : null
  const queue: { path: string; project: string; depth: number }[] = []
  let visited = 0, examined = 0, unreadable = 0
  const stopped = () => options.signal?.aborted || Date.now() >= deadline
  const ignored = (name: string) => name.startsWith('.') || EXCLUDED.has(name.toLowerCase()) || /(?:缓存|权重|归档)/.test(name)

  const recordFile = async (filePath: string, fileName: string, project: string) => {
    if (OMIT_FILES.test(fileName)) return
    const kind = TYPES[extname(fileName).slice(1).toLowerCase()]
    if (!kind) return
    try {
      const info = await stat(filePath)
      if (!info.isFile()) return
      const relDir = relative(root, dirname(filePath))
      const entry: RecentEntry = {
        name: fileName,
        directory: relDir === '.' ? '' : relDir,
        project,
        kind,
        mtime: info.mtimeMs,
        bytes: info.size,
        ...(options.rootIndex !== undefined ? { rootIndex: options.rootIndex } : {}),
        ...(label ? { rootLabel: label } : {})
      }
      insertBounded(data.recent, entry, limit)
      insertBounded(byKind[kind], entry, perKindCap)
    } catch { unreadable++ }
  }

  // opendir streams entries, bounding work even for very large directories.
  const top = await opendir(root)
  for await (const entry of top) {
    if (stopped() || ++examined > maxEntries) { data.limited = true; break }
    if (entry.isSymbolicLink() || ignored(entry.name)) continue
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      let mtime = 0
      try { mtime = (await stat(full)).mtimeMs } catch { unreadable++ }
      data.folders.push({ name: entry.name, mtime, ...(label ? { rootLabel: label } : {}) })
      if (!wanted || wanted.has(entry.name)) queue.push({ path: full, project: entry.name, depth: 0 })
    } else if (entry.isFile() && !wanted) {
      // Allow flat output directories (files directly inside a configured output root).
      await recordFile(full, entry.name, label || '根目录')
    }
  }
  data.folderCount = data.folders.length
  data.folders.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name))
  data.folders = data.folders.slice(0, 3)
  data.scannedProjects = queue.length
  // Breadth first across projects avoids exhausting the budget in the first tree.
  while (queue.length) {
    if (stopped() || visited >= maxDirectories || examined >= maxEntries) { data.limited = true; break }
    const directory = queue.shift()!
    visited++
    try {
      const entries = await opendir(directory.path)
      for await (const entry of entries) {
        if (stopped() || ++examined > maxEntries) { data.limited = true; break }
        if (entry.isSymbolicLink() || ignored(entry.name)) continue
        const path = join(directory.path, entry.name)
        if (entry.isDirectory()) {
          if (directory.depth < maxDepth) queue.push({ path, project: directory.project, depth: directory.depth + 1 })
          else data.limited = true
        } else if (entry.isFile()) {
          await recordFile(path, entry.name, directory.project)
        }
      }
    } catch { unreadable++ }
  }
  const recentByKind: Partial<Record<RecentKind, RecentEntry[]>> = {}
  for (const kind of KINDS) {
    if (byKind[kind].length) recentByKind[kind] = byKind[kind]
  }
  if (Object.keys(recentByKind).length) data.recentByKind = recentByKind
  if (unreadable) data.warning = '部分文件或目录暂不可读，已显示可用记录。'
  if (options.signal?.aborted) data.limited = true
  return data
}

/** Scan multiple configured output folders in parallel and aggregate recent outputs with per-kind protection. */
export async function readLocalRoots(
  roots: readonly LocalRootConfig[],
  options: Omit<ScanOptions, 'rootIndex' | 'rootLabel'> & { scanner?: typeof readLocal } = {}
): Promise<LocalData> {
  const limit = clampRecentLimit(options.limit, DEFAULT_RECENT_LIMIT)
  const perKindCap = Math.min(limit, 100)
  const scanner = options.scanner ?? readLocal
  const primary = roots.find(r => r.enabled)?.path ?? roots[0]?.path ?? ''
  const summaries: LocalRootSummary[] = roots.map(r => ({
    path: r.path,
    label: r.label || folderLabel(r.path),
    enabled: r.enabled !== false,
    folderCount: 0,
    scannedProjects: 0,
    recentCount: 0
  }))

  const enabledIndices = summaries.map((s, index) => (s.enabled ? index : -1)).filter(index => index >= 0)
  if (enabledIndices.length === 0) {
    return {
      root: primary,
      roots: summaries,
      folders: [],
      folderCount: 0,
      recent: [],
      recentLimit: limit,
      scannedProjects: 0,
      limited: false
    }
  }

  const allRecent: RecentEntry[] = []
  const mergedByKind: Record<RecentKind, RecentEntry[]> = { video: [], audio: [], image: [], record: [], document: [] }
  const allFolders: LocalEntry[] = []
  let totalFolderCount = 0
  let totalProjects = 0
  let anyLimited = false
  let anyWarning = false
  let succeeded = 0
  const errors: string[] = []

  await Promise.all(enabledIndices.map(async index => {
    const target = summaries[index]
    try {
      const scanned = await scanner(target.path, {
        ...options,
        limit,
        rootIndex: index,
        rootLabel: target.label
      })
      succeeded++
      target.folderCount = scanned.folderCount
      target.scannedProjects = scanned.scannedProjects
      target.recentCount = scanned.recent.length
      if (scanned.limited) { target.limited = true; anyLimited = true }
      if (scanned.warning) { target.warning = scanned.warning; anyWarning = true }
      totalFolderCount += scanned.folderCount
      totalProjects += scanned.scannedProjects
      for (const folder of scanned.folders) {
        allFolders.push({ ...folder, rootLabel: folder.rootLabel || target.label })
      }
      for (const entry of scanned.recent) {
        allRecent.push({ ...entry, rootIndex: index, rootLabel: entry.rootLabel || target.label })
      }
      if (scanned.recentByKind) {
        for (const kind of KINDS) {
          for (const entry of scanned.recentByKind[kind] ?? []) {
            mergedByKind[kind].push({ ...entry, rootIndex: index, rootLabel: entry.rootLabel || target.label })
          }
        }
      } else {
        for (const entry of scanned.recent) {
          mergedByKind[entry.kind].push({ ...entry, rootIndex: index, rootLabel: entry.rootLabel || target.label })
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      target.error = message
      errors.push(enabledIndices.length === 1 ? message : `${target.label}：${message}`)
    }
  }))

  allFolders.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name))
  allRecent.sort(compareRecent)
  const topRecent = allRecent.slice(0, limit)

  const recentByKind: Partial<Record<RecentKind, RecentEntry[]>> = {}
  for (const kind of KINDS) {
    if (!mergedByKind[kind].length) continue
    mergedByKind[kind].sort(compareRecent)
    const seen = new Set<string>()
    const deduped: RecentEntry[] = []
    for (const item of mergedByKind[kind]) {
      const key = `${item.rootIndex ?? -1}\0${item.directory}\0${item.name}`
      if (seen.has(key)) continue
      seen.add(key)
      deduped.push(item)
      if (deduped.length >= perKindCap) break
    }
    if (deduped.length) recentByKind[kind] = deduped
  }

  return {
    root: primary,
    roots: summaries,
    folders: allFolders.slice(0, 6),
    folderCount: totalFolderCount,
    recent: topRecent,
    ...(Object.keys(recentByKind).length ? { recentByKind } : {}),
    recentLimit: limit,
    scannedProjects: totalProjects,
    limited: anyLimited,
    ...(anyWarning ? { warning: '部分文件或目录暂不可读，已显示可用记录。' } : {}),
    ...(errors.length && succeeded === 0 ? { error: errors.join('；') } : errors.length ? { warning: `部分目录读取失败（${errors.length} 个），已显示其余目录记录。` } : {})
  }
}
