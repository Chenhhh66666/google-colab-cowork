/** Display-only JSON shared by worker, cache and panel. Never includes credentials. */
export type Freshness = { fetchedAt?: number; stale?: boolean; retryAfter?: number }
export type ColabAccount = {
  alias: string
  label?: string
  email: string
  enabled?: boolean
  driver?: 'colabx'
  unauthenticated?: boolean
  balance: number | null
  rate: number | null
  active: number | null
}
export type ColabSession = {
  account: string
  name: string
  endpoint: string
  hardware: string
  shape: string
  variant: string
  status: string
  running?: string
  stale?: boolean
  /** True when status/sessions CLI failed and this card is synthesized from confirmed usage active count. */
  inferred?: boolean
  activeCount?: number
  rate?: number | null
}
export type SessionGroup = { alias: string; sessions: ColabSession[]; error?: string }
export type ColabData = Freshness & {
  accounts: ColabAccount[]
  sessionGroups: SessionGroup[]
  configured?: boolean
  canUseBundledColabx?: boolean
  error?: string
}

export type DriveEntry = { id: string; name: string; kind: string; modified: string; bytes: number | null }
export type DriveQuota = Freshness & {
  status: 'ready' | 'login' | 'unavailable' | 'unconfigured'
  used: number | null
  limit: number | null
  driveUsed: number | null
  trashUsed: number | null
  account: string
  /** Legacy gdrive quota ignores --json; retain its rounded display values. */
  display?: { used: string; limit: string | null; trash: string | null }
  error?: string
}
export type DriveFolderUsage = Freshness & { id: string; name: string; bytes: number; files: number; partial: boolean; error?: string }
export type DriveData = Freshness & {
  folder: string
  /** Deep link to the configured folder; absent when no folder ID is configured. */
  folderUrl?: string
  /** Optional one-line note from settings, shown under the Drive card. */
  shareNote?: string
  account: string
  entries: DriveEntry[]
  listedBytes: number
  sizePartial: boolean
  hasMore: boolean
  folders?: DriveFolderUsage[]
  libraryBytes?: number
  error?: string
  quota: DriveQuota
}

export type LocalEntry = { name: string; mtime: number; rootLabel?: string }
export type RecentKind = 'video' | 'audio' | 'image' | 'record' | 'document'
export type RecentEntry = {
  name: string
  directory: string
  project: string
  kind: RecentKind
  mtime: number
  bytes: number
  rootIndex?: number
  rootLabel?: string
}
export type LocalRootSummary = {
  path: string
  label: string
  enabled: boolean
  folderCount: number
  scannedProjects: number
  recentCount: number
  limited?: boolean
  warning?: string
  error?: string
}
export type LocalData = Freshness & {
  root: string
  roots?: LocalRootSummary[]
  folders: LocalEntry[]
  folderCount: number
  recent: RecentEntry[]
  /** Per-kind reserve entries so a burst in one kind cannot crowd out other categories. */
  recentByKind?: Partial<Record<RecentKind, RecentEntry[]>>
  recentLimit?: number
  pickerSupported?: boolean
  scannedProjects: number
  limited: boolean
  warning?: string
  error?: string
}
export type Snapshot = {
  fetchedAt: number
  colab: ColabData
  drive: DriveData
  local: LocalData
  cached?: boolean
  refreshing?: boolean
  generation?: number
  error?: string
}
export type PreviewChunk = {
  /** Base64 bytes for [offset, next). */
  data: string
  offset: number
  next: number
  size: number
  done: boolean
  mime: string
}
export type LoginLaunchResult = {
  launched: boolean
  command: string
  note: string
}
export type FolderPickResult = {
  supported: boolean
  paths: string[]
  cancelled: boolean
  error?: string
}
export type PanelUiState = {
  open: {
    colab: boolean
    drive: boolean
    recent: boolean
    local: boolean
    guide: boolean
  }
  guideTouched?: boolean
  recentKind?: 'all' | RecentKind
  showAll?: boolean
}
export type DoctorCheck = {
  id: string
  label: string
  ok: boolean
  optional?: boolean
  detail: string
  hint?: string
}
export type InstalledSkillsStatus = {
  targetDir: string
  skills: { name: string; title: string; installed: boolean; sourcePath: string; targetPath: string }[]
  allInstalled: boolean
}
export type DoctorReport = {
  checkedAt: number
  ready: boolean
  checks: DoctorCheck[]
  skillsStatus: InstalledSkillsStatus
  coworkCliPath: string
  bundledColabxPath: string
  runtimeConfigPath: string
}

declare module 'orca' {
  interface PluginRequests {
    'snapshot.get': { input?: { force?: boolean }; output: Snapshot }
    'preview.read': { input: { path: string; offset?: number }; output: PreviewChunk }
    'preview.open': { input: { path: string }; output: { opened: true } }
    'colab.toggleAccount': { input: { alias: string; enabled: boolean }; output: Snapshot }
    'colab.addAccount': {
      input: {
        alias: string
        label?: string
        email?: string
        driver?: 'colabx'
        colabxPath?: string
        useBundledColabx?: boolean
        startLogin?: boolean
      }
      output: { snapshot: Snapshot; login?: LoginLaunchResult }
    }
    'colab.removeAccount': { input: { alias: string }; output: Snapshot }
    'colab.login': { input: { alias: string }; output: LoginLaunchResult }
    'local.pickFolders': { output: FolderPickResult }
    'local.addRoots': { input: { paths: string[]; label?: string }; output: { snapshot: Snapshot; added: number; skipped: number } }
    'local.toggleRoot': { input: { path: string; enabled: boolean }; output: Snapshot }
    'local.removeRoot': { input: { path: string }; output: Snapshot }
    'local.setRecentLimit': { input: { limit: number }; output: Snapshot }
    'drive.initSubfolders': { output: { created: string[]; existing: string[]; failed: { name: string; error: string }[] } }
    'cowork.doctor': { output: DoctorReport }
    'cowork.installSkills': { output: InstalledSkillsStatus & { installedNow: string[] } }
    'ui.getState': { output: PanelUiState | null }
    'ui.setState': { input: PanelUiState; output: PanelUiState }
  }
  interface PluginPanelEvents { 'snapshot.updated': Snapshot }
}
