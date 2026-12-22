import { open, realpath, stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import type { PreviewChunk } from './protocol'

/** Raw bytes per preview.read answer; base64 stays well under the host's 1 MiB JSON limit. */
export const PREVIEW_CHUNK_BYTES = 384 * 1024
export const PREVIEW_MAX_BYTES = 200 * 1024 * 1024

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', ogg: 'audio/ogg'
}

function isInside(base: string, target: string): boolean {
  const rel = relative(base, target)
  return Boolean(rel && !rel.startsWith('..') && !isAbsolute(rel))
}

function normalizeRoots(roots: string | readonly string[]): string[] {
  const list = typeof roots === 'string' ? [roots] : Array.from(roots)
  return list.map(r => (typeof r === 'string' ? r.trim() : '')).filter(Boolean)
}

/** Only files inside one of the configured local roots, with a previewable media extension. */
export async function resolveMediaPath(roots: string | readonly string[], candidate: unknown): Promise<{ path: string; mime: string; size: number }> {
  if (typeof candidate !== 'string' || !candidate.trim()) throw new Error('文件路径无效')
  const configured = normalizeRoots(roots)
  if (!configured.length) throw new Error('未配置本地工作区路径')

  const bases: string[] = []
  for (const root of configured) {
    try { bases.push(await realpath(resolve(root))) } catch { /* skip missing root */ }
  }
  if (!bases.length) throw new Error('本地工作区目录不可访问')

  const target = resolve(candidate)
  if (!bases.some(base => isInside(base, target))) throw new Error('只能预览本地工作区内的文件')
  const mime = MEDIA_TYPES[extname(target).slice(1).toLowerCase()]
  if (!mime) throw new Error('仅支持预览图像、音频和视频文件')
  let real: string
  try { real = await realpath(target) } catch { throw new Error('文件不存在或已被移动') }
  if (!bases.some(base => isInside(base, real))) throw new Error('只能预览本地工作区内的文件')
  const info = await stat(real)
  if (!info.isFile()) throw new Error('文件不存在或不是普通文件')
  if (info.size > PREVIEW_MAX_BYTES) throw new Error('文件过大，无法在面板内预览')
  return { path: real, mime, size: info.size }
}

export async function readPreviewChunk(roots: string | readonly string[], candidate: unknown, offset: unknown = 0): Promise<PreviewChunk> {
  const { path, mime, size } = await resolveMediaPath(roots, candidate)
  const start = typeof offset === 'number' && Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0
  if (start >= size) return { data: '', offset: start, next: size, size, done: true, mime }
  const length = Math.min(PREVIEW_CHUNK_BYTES, size - start)
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, start)
    const next = start + bytesRead
    return { data: buffer.subarray(0, bytesRead).toString('base64'), offset: start, next, size, done: next >= size, mime }
  } finally {
    await handle.close()
  }
}

/** Opens a validated media file in the system's default app (for codecs the panel cannot play). */
export async function openMediaFile(roots: string | readonly string[], candidate: unknown): Promise<{ opened: true }> {
  const { path } = await resolveMediaPath(roots, candidate)
  const command = process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'win32' ? ['/d', '/c', 'start', '', path] : [path]
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
  child.on('error', () => undefined)
  child.unref()
  return { opened: true }
}
