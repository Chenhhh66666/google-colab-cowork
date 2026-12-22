import { execFile } from 'node:child_process'
import type { FolderPickResult } from './protocol'

/**
 * Orca's plugin host API currently exposes files.saveAs only (no directory open dialog).
 * Because this plugin runs as a trusted-worker, we bridge to the OS native folder picker
 * (supporting multi-select on Windows/macOS/Linux) while keeping manual path entry in the UI.
 */
export function isFolderPickerSupported(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' || platform === 'darwin' || platform === 'linux'
}

const WIN32_PICKER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$code = @"',
  'using System;',
  'using System.Collections.Generic;',
  'using System.Runtime.InteropServices;',
  'public static class OrcaFolderPicker {',
  '  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialogRCW {}',
  '  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IFileOpenDialog {',
  '    [PreserveSig] int Show(IntPtr parent);',
  '    void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();',
  '    void SetOptions(uint fos);',
  '    void GetOptions(out uint fos);',
  '    void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();',
  '    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);',
  '    void SetOkButtonLabel(); void SetFileNameLabel(); void GetResult(); void AddPlace(); void SetDefaultExtension(); void Close(); void SetClientGuid(); void ClearClientData(); void SetFilter();',
  '    void GetResults(out IShellItemArray ppenum);',
  '    void GetSelectedItems();',
  '  }',
  '  [ComImport, Guid("B63EA76D-1F85-456F-A19C-48159EFA858B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IShellItemArray {',
  '    void BindToHandler(); void GetPropertyStore(); void GetPropertyDescriptionList(); void GetAttributes();',
  '    void GetCount(out uint count);',
  '    void GetItemAt(uint index, out IShellItem item);',
  '  }',
  '  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IShellItem {',
  '    void BindToHandler(); void GetParent();',
  '    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string name);',
  '  }',
  '  public static string[] Pick(string title) {',
  '    var dialog = (IFileOpenDialog)(new FileOpenDialogRCW());',
  '    uint options; dialog.GetOptions(out options);',
  '    // FOS_PICKFOLDERS (0x20) | FOS_FORCEFILESYSTEM (0x40) | FOS_ALLOWMULTISELECT (0x200) | FOS_PATHMUSTEXIST (0x800)',
  '    dialog.SetOptions(options | 0x20u | 0x40u | 0x200u | 0x800u);',
  '    dialog.SetTitle(title);',
  '    int hr = dialog.Show(IntPtr.Zero);',
  '    if (hr != 0) return new string[0];',
  '    IShellItemArray items; dialog.GetResults(out items);',
  '    uint count; items.GetCount(out count);',
  '    var list = new List<string>();',
  '    for (uint i = 0; i < count; i++) {',
  '      IShellItem item; items.GetItemAt(i, out item);',
  '      string path; item.GetDisplayName(0x80058000u, out path);',
  '      if (!string.IsNullOrEmpty(path)) list.Add(path);',
  '    }',
  '    return list.ToArray();',
  '  }',
  '}',
  '"@',
  'try {',
  '  Add-Type -TypeDefinition $code -Language CSharp',
  '  $picked = [OrcaFolderPicker]::Pick("选择本地产出物文件夹（可按住 Ctrl 多选）")',
  '  if ($picked -and $picked.Count -gt 0) { ConvertTo-Json -InputObject @($picked) -Compress } else { "[]" }',
  '} catch {',
  '  Add-Type -AssemblyName System.Windows.Forms',
  '  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
  '  $dlg.Description = "选择本地产出物文件夹"',
  '  if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {',
  '    ConvertTo-Json -InputObject @($dlg.SelectedPath) -Compress',
  '  } else { "[]" }',
  '}'
].join('\n')

function execPicker(command: string, args: string[], signal?: AbortSignal): Promise<{ stdout: string; code: number | null; notFound?: boolean }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('已取消选择')); return }
    const child = execFile(command, args, {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 512 * 1024,
      timeout: 120_000,
      env: { ...process.env, NO_COLOR: '1' }
    }, (error, stdout) => {
      signal?.removeEventListener('abort', onAbort)
      if (!error) { resolve({ stdout, code: 0 }); return }
      const err = error as NodeJS.ErrnoException & { code?: number | string }
      if (err.code === 'ENOENT') { resolve({ stdout: '', code: null, notFound: true }); return }
      const numericCode = typeof err.code === 'number' ? err.code : 1
      resolve({ stdout: stdout || '', code: numericCode })
    })
    const onAbort = () => { child.kill(); reject(new Error('已取消选择')) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function pickFolders(options: { signal?: AbortSignal } = {}): Promise<FolderPickResult> {
  if (!isFolderPickerSupported()) {
    return { supported: false, paths: [], cancelled: false, error: '当前系统不支持原生目录选择，请手动输入目录路径。' }
  }
  try {
    if (process.platform === 'win32') {
      const encoded = Buffer.from(WIN32_PICKER_SCRIPT, 'utf16le').toString('base64')
      const { stdout } = await execPicker('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded
      ], options.signal)
      const trimmed = stdout.trim()
      if (!trimmed) return { supported: true, paths: [], cancelled: true }
      const parsed = JSON.parse(trimmed)
      const paths = (Array.isArray(parsed) ? parsed : [parsed]).filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      return { supported: true, paths, cancelled: paths.length === 0 }
    }
    if (process.platform === 'darwin') {
      const script = [
        'set picked to choose folder with prompt "选择本地产出物文件夹（可多选）" with multiple selections allowed',
        'set out to ""',
        'repeat with itemRef in picked',
        '  set out to out & POSIX path of itemRef & linefeed',
        'end repeat',
        'return out'
      ].join('\n')
      const { stdout, code } = await execPicker('osascript', ['-e', script], options.signal)
      if (code !== 0) return { supported: true, paths: [], cancelled: true }
      const paths = stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      return { supported: true, paths, cancelled: paths.length === 0 }
    }
    // Linux: try zenity (supports multi-select), then kdialog (single select)
    const zenity = await execPicker('zenity', ['--file-selection', '--directory', '--multiple', '--separator=\n', '--title=选择本地产出物文件夹'], options.signal)
    if (!zenity.notFound) {
      if (zenity.code !== 0) return { supported: true, paths: [], cancelled: true }
      const paths = zenity.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      return { supported: true, paths, cancelled: paths.length === 0 }
    }
    const kdialog = await execPicker('kdialog', ['--getexistingdirectory', process.env.HOME || '/'], options.signal)
    if (!kdialog.notFound) {
      if (kdialog.code !== 0) return { supported: true, paths: [], cancelled: true }
      const paths = kdialog.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      return { supported: true, paths, cancelled: paths.length === 0 }
    }
    return { supported: false, paths: [], cancelled: false, error: '未检测到 zenity 或 kdialog，请手动输入目录路径。' }
  } catch (error) {
    return { supported: true, paths: [], cancelled: false, error: error instanceof Error ? error.message : String(error) }
  }
}
