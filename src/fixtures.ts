import type { Snapshot } from './protocol'

/** Synthetic scenarios only; the live panel never imports this file. */
export function sampleSnapshot(): Snapshot {
  const now = Date.now()
  return {
    fetchedAt: now,
    colab: {
      configured: true,
      canUseBundledColabx: true,
      accounts: [
        { alias: 'studio', label: '主力账号', email: 'studio@example.com', enabled: true, driver: 'colabx', balance: 200, rate: 0, active: 0 },
        { alias: 'render', label: '渲染专用', email: 'render@example.com', enabled: true, driver: 'colabx', balance: 150.5, rate: 1.07, active: 1 }
      ],
      sessionGroups: [
        { alias: 'studio', sessions: [] },
        { alias: 'render', sessions: [{ account: 'render', name: '视频渲染任务', endpoint: 'gpu-abc', hardware: 'T4', shape: 'High-RAM', variant: 'GPU', status: 'BUSY', running: 'train_lora.py' }] }
      ]
    },
    drive: {
      folder: '模型库', folderUrl: 'https://drive.google.com/drive/folders/folder-123',
      shareNote: '已共享给 teammate@example.com · 可写',
      account: 'library@example.com', listedBytes: 4e9, sizePartial: false, hasMore: false,
      folders: [
        { id: 'f-lora', name: 'loras', bytes: 2.1e9, files: 6, partial: false },
        { id: 'f-ckpt', name: 'checkpoints', bytes: 1.9e9, files: 2, partial: false }
      ],
      libraryBytes: 4e9,
      entries: [{ id: 'model-1', name: 'cinematic-model.safetensors', kind: 'application/octet-stream', modified: '', bytes: 4e9 }],
      quota: { status: 'ready', used: 32e9, limit: 100e9, driveUsed: 24e9, trashUsed: 1e9, account: 'quota@example.com' }
    },
    local: {
      root: 'D:\\Projects',
      roots: [
        { path: 'D:\\Projects', label: 'Projects', enabled: true, folderCount: 6, scannedProjects: 3, recentCount: 6 },
        { path: 'E:\\MediaExports', label: 'MediaExports', enabled: true, folderCount: 3, scannedProjects: 1, recentCount: 2 }
      ],
      folderCount: 9, scannedProjects: 4, limited: false, recentLimit: 24, pickerSupported: true,
      folders: [
        { name: 'project-a', mtime: now, rootLabel: 'Projects' },
        { name: 'project-b', mtime: now - 3600000, rootLabel: 'Projects' },
        { name: 'exports-2026', mtime: now - 7200000, rootLabel: 'MediaExports' }
      ],
      recent: Array.from({ length: 8 }, (_, i) => ({
        name: ['render_08_final.mp4', 'storyboard_notes.md', 'article_draft.md', 'frame_01.png',
          'voiceover.wav', 'task_log.json', 'delivery_notes.pdf', 'cover_final.webp'][i],
        directory: i === 2 ? 'project-b\\drafts' : 'project-a\\outputs',
        project: i === 2 ? 'project-b' : 'project-a',
        kind: (['video', 'record', 'record', 'image', 'audio', 'record', 'document', 'image'] as const)[i],
        mtime: now - (i + 1) * 3600000, bytes: (i + 1) * 1024000,
        rootIndex: i >= 6 ? 1 : 0,
        rootLabel: i >= 6 ? 'MediaExports' : 'Projects'
      }))
    }
  }
}
export function emptySnapshot(): Snapshot {
  const s = sampleSnapshot()
  s.colab = { configured: true, canUseBundledColabx: true, accounts: [], sessionGroups: [] }
  s.drive.entries = []; s.drive.listedBytes = 0; s.drive.folders = []; s.drive.libraryBytes = 0
  s.drive.quota = { status: 'login', used: null, limit: null, driveUsed: null, trashUsed: null, account: '', error: 'gdrive 尚未登录，完成登录后刷新即可查看总存储。' }
  s.local = { root: s.local.root, roots: [{ path: s.local.root, label: 'Projects', enabled: true, folderCount: 0, scannedProjects: 0, recentCount: 0 }], folderCount: 0, folders: [], recent: [], recentLimit: 24, pickerSupported: true, scannedProjects: 0, limited: false }
  return s
}
export function unconfiguredSnapshot(): Snapshot {
  const s = emptySnapshot()
  s.colab = { configured: false, canUseBundledColabx: true, accounts: [], sessionGroups: [],
    error: '未配置 colabx.py 路径：请在 Orca 设置 → 插件 → Google Colab Cowork 中填写，或直接点击下方添加账号启用内置脚本。' }
  s.drive = { folder: '模型库', account: '', entries: [], listedBytes: 0, sizePartial: false, hasMore: false, folders: [],
    error: '未配置 Google Drive 文件夹 ID：请在 Orca 设置 → 插件 → Google Colab Cowork 中填写。',
    quota: { status: 'unconfigured', used: null, limit: null, driveUsed: null, trashUsed: null, account: '',
      error: '未配置 gdrive 可执行文件路径，已跳过账号总存储配额。' } }
  s.local = { root: '', roots: [], folderCount: 0, folders: [], recent: [], recentLimit: 24, pickerSupported: true, scannedProjects: 0, limited: false,
    error: '未配置本地工作区路径：请在下方选择文件夹，或在 Orca 设置 → 插件 → Google Colab Cowork 中填写。' }
  return s
}
