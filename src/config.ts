import type { JsonValue } from 'orca/worker'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_RECENT_LIMIT = 24
export const MIN_RECENT_LIMIT = 5
export const MAX_RECENT_LIMIT = 200
export const RECENT_LIMIT_PRESETS = [24, 50, 100, 200] as const

export type ConfiguredColabAccount = {
  alias: string
  label?: string
  email?: string
  enabled: boolean
  driver: 'colabx'
}

export type LocalRootConfig = {
  path: string
  label: string
  enabled: boolean
}

/** Per-user configuration read from Orca Settings (contributes.settings). Nothing personal ships in code. */
export type Config = {
  colabxPath: string
  colabAccounts: string[]
  colabAccountsConfig: ConfiguredColabAccount[]
  pythonCommand: string
  gdrivePath: string
  orcaCommand: string
  driveFolderId: string
  driveFolderName: string
  driveSubfolders: string[]
  localRoot: string
  localRoots: LocalRootConfig[]
  localProjects: string[]
  recentLimit: number
  shareNote: string
}

export const DEFAULT_CONFIG: Config = {
  colabxPath: '',
  colabAccounts: [],
  colabAccountsConfig: [],
  pythonCommand: 'python',
  gdrivePath: '',
  orcaCommand: 'orca',
  driveFolderId: '',
  driveFolderName: '模型库',
  driveSubfolders: ['diffusion_models', 'text_encoders', 'loras', 'vae', 'checkpoints'],
  localRoot: '',
  localRoots: [],
  localProjects: [],
  recentLimit: DEFAULT_RECENT_LIMIT,
  shareNote: ''
}

const str = (value: JsonValue | undefined, fallback: string) => typeof value === 'string' ? value.trim() : fallback
const list = (value: JsonValue | undefined, fallback: string[]) =>
  typeof value === 'string' ? value.split(',').map(item => item.trim()).filter(Boolean) : fallback

export function isValidAlias(alias: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(alias)
}

export function folderLabel(dirPath: string): string {
  const cleaned = dirPath.trim().replace(/[\\/]+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || cleaned
}

export function normalizePathKey(dirPath: string): string {
  const trimmed = dirPath.trim()
  if (!trimmed) return ''
  const normalized = trimmed.replace(/[\\/]+$/, '') || trimmed
  return process.platform === 'win32' ? normalized.replace(/\//g, '\\').toLowerCase() : normalized
}

export function clampRecentLimit(value: unknown, fallback = DEFAULT_RECENT_LIMIT): number {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(MIN_RECENT_LIMIT, Math.min(MAX_RECENT_LIMIT, Math.round(numeric)))
}

export function parseColabAccountsConfig(value: JsonValue | undefined): ConfiguredColabAccount[] {
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const accounts: ConfiguredColabAccount[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const record = item as Record<string, unknown>
      const alias = typeof record.alias === 'string' ? record.alias.trim() : ''
      if (!alias || !isValidAlias(alias)) continue
      const key = alias.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const label = typeof record.label === 'string' && record.label.trim() ? record.label.trim().slice(0, 64) : undefined
      const email = typeof record.email === 'string' && record.email.trim() ? record.email.trim().slice(0, 128) : undefined
      accounts.push({
        alias,
        ...(label ? { label } : {}),
        ...(email ? { email } : {}),
        enabled: record.enabled !== false,
        driver: 'colabx'
      })
    }
    return accounts
  } catch {
    return []
  }
}

export function serializeColabAccountsConfig(accounts: readonly ConfiguredColabAccount[]): string {
  const clean = accounts.map(account => ({
    alias: account.alias.trim(),
    ...(account.label?.trim() ? { label: account.label.trim().slice(0, 64) } : {}),
    ...(account.email?.trim() ? { email: account.email.trim().slice(0, 128) } : {}),
    enabled: account.enabled !== false,
    driver: 'colabx' as const
  }))
  return JSON.stringify(clean)
}

/** Merge structured account settings with legacy comma-separated colabAccounts (100% backward compatible). */
export function mergeConfiguredAccounts(config: Pick<Config, 'colabAccountsConfig' | 'colabAccounts'>): ConfiguredColabAccount[] {
  const merged: ConfiguredColabAccount[] = []
  const seen = new Set<string>()
  for (const item of config.colabAccountsConfig) {
    const key = item.alias.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  for (const alias of config.colabAccounts) {
    const trimmed = alias.trim()
    if (!trimmed || !isValidAlias(trimmed)) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ alias: trimmed, enabled: true, driver: 'colabx' })
  }
  return merged
}

export function parseLocalRoots(rawRoots: JsonValue | undefined, legacyRoot: string): LocalRootConfig[] {
  const raw = typeof rawRoots === 'string' ? rawRoots.trim() : ''
  const seen = new Set<string>()
  const result: LocalRootConfig[] = []
  const push = (dirPath: string, label?: string, enabled = true) => {
    const trimmed = dirPath.trim()
    if (!trimmed) return
    const key = normalizePathKey(trimmed)
    if (!key || seen.has(key)) return
    seen.add(key)
    result.push({ path: trimmed, label: label?.trim().slice(0, 64) || folderLabel(trimmed), enabled })
  }
  if (raw) {
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string') {
              push(item)
            } else if (item && typeof item === 'object' && !Array.isArray(item)) {
              const record = item as Record<string, unknown>
              if (typeof record.path === 'string') {
                push(record.path, typeof record.label === 'string' ? record.label : undefined, record.enabled !== false)
              }
            }
          }
          return result
        }
      } catch {
        // Fall through to plain-text path splitting if user typed non-JSON text.
      }
    }
    for (const part of raw.split(/[\r\n;]+/)) push(part)
    if (result.length) return result
  }
  if (legacyRoot.trim()) push(legacyRoot)
  return result
}

export function serializeLocalRoots(roots: readonly LocalRootConfig[]): string {
  const clean = roots.map(root => ({
    path: root.path.trim(),
    label: root.label.trim().slice(0, 64) || folderLabel(root.path),
    enabled: root.enabled !== false
  }))
  return JSON.stringify(clean)
}

export function hasAnyConfiguredSource(config: Config): boolean {
  return Boolean(
    config.colabxPath
    || config.gdrivePath
    || config.driveFolderId
    || config.localRoot
    || config.localRoots.length > 0
    || config.colabAccountsConfig.length > 0
    || config.colabAccounts.length > 0
  )
}

/** Missing or wrongly typed settings fall back to defaults; an explicitly empty string means "off". */
export function parseConfig(settings: Record<string, JsonValue> = {}): Config {
  const d = DEFAULT_CONFIG
  const legacyLocalRoot = str(settings.localRoot, d.localRoot)
  const localRoots = parseLocalRoots(settings.localRoots, legacyLocalRoot)
  const primaryLocalRoot = localRoots.find(r => r.enabled)?.path ?? localRoots[0]?.path ?? legacyLocalRoot
  return {
    colabxPath: str(settings.colabxPath, d.colabxPath),
    colabAccounts: list(settings.colabAccounts, d.colabAccounts),
    colabAccountsConfig: parseColabAccountsConfig(settings.colabAccountsConfig),
    pythonCommand: str(settings.pythonCommand, d.pythonCommand) || d.pythonCommand,
    gdrivePath: str(settings.gdrivePath, d.gdrivePath),
    orcaCommand: str(settings.orcaCommand, d.orcaCommand) || d.orcaCommand,
    driveFolderId: str(settings.driveFolderId, d.driveFolderId),
    driveFolderName: str(settings.driveFolderName, d.driveFolderName) || d.driveFolderName,
    driveSubfolders: list(settings.driveSubfolders, d.driveSubfolders),
    localRoot: primaryLocalRoot,
    localRoots,
    localProjects: list(settings.localProjects, d.localProjects),
    recentLimit: clampRecentLimit(settings.recentLimit, d.recentLimit),
    shareNote: str(settings.shareNote, d.shareNote)
  }
}

/** Resolve the configured Orca command: an explicit path wins, else the standard Windows install, else PATH. */
export function resolveOrcaCommand(configured: string): string {
  if (configured.includes('/') || configured.includes('\\')) return configured
  if (configured && configured.toLowerCase() !== 'orca') return configured
  const local = process.env.LOCALAPPDATA
  if (local) {
    const exe = join(local, 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
    if (existsSync(exe)) return exe
  }
  return configured || 'orca'
}
