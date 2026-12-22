import type { ColabAccount, ColabData, DriveQuota, LocalData, RecentEntry, RecentKind, Snapshot } from './protocol'

export const LINKS = {
  colab: 'https://colab.research.google.com/',
  storage: 'https://one.google.com/storage'
}
export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '大小未知'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const index = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1))
  return `${Number((bytes / 1000 ** index).toFixed(index > 0 ? 1 : 0))} ${units[index]}`
}
export function enabledColabAccounts(colab: ColabData): ColabAccount[] {
  return colab.accounts.filter(a => a.enabled !== false)
}
export function computeSummary(colab: ColabData) {
  const activeAccounts = enabledColabAccounts(colab)
  const disabledCount = colab.accounts.length - activeAccounts.length
  const enabledAliases = new Set(activeAccounts.map(a => a.alias))
  const balances = activeAccounts.filter(a => a.balance !== null)
  const rates = activeAccounts.filter(a => a.rate !== null)
  const sessions = colab.sessionGroups
    .filter(g => !colab.accounts.length || enabledAliases.has(g.alias))
    .flatMap(g => g.sessions)
  const active = activeAccounts.reduce((sum, account) => sum + Math.max(account.active ?? 0,
    sessions.filter(s => s.account === account.alias).length), 0)
  const relevantGroups = colab.sessionGroups.filter(g => !colab.accounts.length || enabledAliases.has(g.alias))
  return {
    balance: balances.length ? balances.reduce((sum, a) => sum + a.balance!, 0) : null,
    partial: balances.length < activeAccounts.length || Boolean(colab.error),
    rate: rates.length ? rates.reduce((sum, a) => sum + a.rate!, 0) : null,
    active: activeAccounts.some(a => a.active !== null) || relevantGroups.some(g => !g.error && enabledAliases.has(g.alias)) ? active : null,
    uncertain: Boolean(colab.error) || activeAccounts.some(a => a.active === null) || relevantGroups.some(g => g.error),
    sessions,
    enabledCount: activeAccounts.length,
    disabledCount
  }
}
export type Remaining = { hours: number | null; unlimited: boolean; partial: boolean }

/** Balance ÷ current burn rate; pooled across enabled accounts because their quotas are spent together. */
export function estimateRemaining(colab: ColabData): Remaining {
  const accounts = enabledColabAccounts(colab)
  if (!accounts.length) return { hours: null, unlimited: false, partial: colab.accounts.length === 0 }
  // A missing balance or rate is unknown, never treated as zero consumption.
  if (Boolean(colab.error) || accounts.some(a => a.balance === null || a.rate === null)) {
    return { hours: null, unlimited: false, partial: true }
  }
  const balance = accounts.reduce((sum, a) => sum + a.balance!, 0)
  const rate = accounts.reduce((sum, a) => sum + a.rate!, 0)
  if (rate <= 0) return { hours: null, unlimited: true, partial: false }
  return { hours: balance / rate, unlimited: false, partial: false }
}
export function accountRemaining(account: ColabAccount): Remaining {
  if (account.enabled === false) return { hours: null, unlimited: false, partial: false }
  if (account.balance === null || account.rate === null) return { hours: null, unlimited: false, partial: true }
  if (account.rate <= 0) return { hours: null, unlimited: true, partial: false }
  return { hours: account.balance / account.rate, unlimited: false, partial: false }
}
export function formatDuration(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return '—'
  if (hours < 1) return '不足 1 小时'
  if (hours < 48) return `约 ${hours < 10 ? hours.toFixed(1) : Math.round(hours)} 小时`
  const days = hours / 24
  if (days < 10) return `约 ${days.toFixed(1)} 天`
  if (days < 365) return `约 ${Math.round(days)} 天`
  return `约 ${(days / 365).toFixed(1)} 年`
}
export function accountTimeText(remaining: Remaining): string {
  if (remaining.unlimited) return '未在消耗'
  if (remaining.hours === null) return '剩余未知'
  return `剩余${formatDuration(remaining.hours)}`
}
export const KIND_LABEL: Record<RecentKind, string> = {
  video: '视频', audio: '音频', image: '图像', record: '记录', document: '文档'
}
export function shortDirectory(directory: string): string {
  if (!directory) return '根目录'
  const parts = directory.split(/[\\/]/)
  if (parts.length <= 2) return parts.join(' / ')
  return `${parts[0]} / … / ${parts[parts.length - 1]}`
}

/** Merge overall recent items with per-kind reserve pool so category filters are not starved by bursts in another kind. */
export function recentEntriesForKind(local: Pick<LocalData, 'recent' | 'recentByKind' | 'recentLimit'>, kind: 'all' | RecentKind): RecentEntry[] {
  const limit = local.recentLimit ?? 24
  if (kind === 'all') return local.recent.slice(0, limit)
  const seen = new Set<string>()
  const merged: RecentEntry[] = []
  const push = (entry: RecentEntry) => {
    if (entry.kind !== kind) return
    const key = `${entry.rootIndex ?? -1}\0${entry.directory}\0${entry.name}`
    if (seen.has(key)) return
    seen.add(key)
    merged.push(entry)
  }
  for (const entry of local.recent) push(entry)
  for (const entry of local.recentByKind?.[kind] ?? []) push(entry)
  merged.sort((a, b) => b.mtime - a.mtime || b.bytes - a.bytes || a.name.localeCompare(b.name))
  return merged.slice(0, limit)
}

export function formatQuotaValue(quota: DriveQuota, field: 'used' | 'limit' | 'trashUsed'): string {
  const raw = field === 'trashUsed' ? quota.display?.trash : quota.display?.[field]
  const match = raw?.match(/^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB|PB)$/i)
  if (!match) return formatBytes(quota[field])
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let n = Number(match[1]), at = units.indexOf(match[2].toUpperCase())
  while (n >= 1024 && at < units.length - 1) { n /= 1024; at++ }
  return `${at === 0 ? n : n.toFixed(1)} ${units[at]}`
}
export function formatPercent(percent: number): string {
  return percent > 0 && percent < 0.01 ? '<0.01%' : `${percent.toFixed(percent < 1 && percent > 0 ? 2 : 1)}%`
}

/** A completed push can arrive before its older cache-hit response. */
export function acceptSnapshot(previous: Snapshot | null, next: Snapshot): boolean {
  if (!previous) return true
  const before = previous.generation ?? previous.fetchedAt, after = next.generation ?? next.fetchedAt
  return after > before || after === before && !(next.refreshing && !previous.refreshing)
}
