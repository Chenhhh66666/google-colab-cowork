import type { Snapshot } from './protocol'

export type SnapshotCache = { read(): Promise<Snapshot | null>; write(snapshot: Snapshot): Promise<void> }
/** Strip undefined-valued keys so every host request/post carries a plain JSON value. */
function plain<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T }
export type SnapshotServiceOptions = {
  cache: SnapshotCache
  refresh(previous: Snapshot | null, signal: AbortSignal): Promise<Snapshot>
  post(snapshot: Snapshot): void
  now?: () => number
  /** A snapshot younger than this is served as-is; opening the panel again does not re-query every source. */
  minRefreshMs?: number
}

/** One bounded background job per worker. No intervals, polling, or per-panel jobs. */
export function createSnapshotService(options: SnapshotServiceOptions) {
  let current: Snapshot | null = null
  let loaded: Promise<void> | undefined
  let active: Promise<Snapshot> | null = null
  let controller: AbortController | undefined
  let stopped = false, generation = 0
  const now = options.now ?? Date.now

  function ensureLoaded() {
    return loaded ??= options.cache.read().then(value => {
      if (!stopped) { current = value; generation = value?.generation ?? 0 }
    }).catch(() => { /* corrupt/missing cache is a cold start */ })
  }
  function start(): Promise<Snapshot> {
    if (active) return active
    if (stopped) return Promise.reject(new Error('同步已停止'))
    controller = new AbortController()
    const signal = controller.signal
    generation = Math.max(now(), generation + 1)
    const revision = generation
    active = Promise.resolve().then(() => options.refresh(current, signal)).then(async value => {
      if (stopped || signal.aborted) throw new Error('同步已取消')
      let next: Snapshot = plain({ ...value, generation: revision, cached: false, refreshing: false })
      current = next
      // Disk I/O is small and atomic. A write failure never discards fresh live data.
      try { await options.cache.write(next) } catch { next = { ...next, error: '本地缓存未能保存，下次打开将重新同步。' } }
      if (stopped || signal.aborted) throw new Error('同步已取消')
      current = next
      options.post(next)
      return next
    }).catch(error => {
      if (stopped || !current) throw error
      const next: Snapshot = plain({ ...current, generation: revision, cached: true, refreshing: false,
        error: '后台同步未完成，保留上次数据，可点击刷新重试。' })
      current = next
      options.post(next)
      return next
    }).finally(() => { active = null; controller = undefined })
    // Cache-hit callers return immediately; this keeps a later rejection handled.
    void active.catch(() => undefined)
    return active
  }
  return {
    async get(force = false): Promise<Snapshot> {
      await ensureLoaded()
      if (stopped) throw new Error('同步已停止')
      if (!force && current && now() - current.fetchedAt < (options.minRefreshMs ?? 0)) {
        return plain({ ...current, cached: false, refreshing: false })
      }
      const job = start()
      if (current) return plain({ ...current, generation, cached: true, refreshing: true })
      return plain(await job)
    },
    async stop(): Promise<void> {
      stopped = true
      controller?.abort()
      if (active) await active.catch(() => undefined)
    }
  }
}
