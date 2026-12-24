#!/usr/bin/env node
/**
 * Google Colab Cowork — Zero-dependency MCP stdio server for Orca agents.
 * Reads the plugin's non-secret runtime-config.json (kept outside the plugin folder)
 * and delegates Colab training / Drive model storage operations to sibling tools/cowork.py.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SERVER_INFO = { name: 'colab-cowork', version: '1.4.3' }
const PROTOCOL_VERSION = '2024-11-05'
const TOOLS_DIR = dirname(fileURLToPath(import.meta.url))
const COWORK_PY = join(TOOLS_DIR, 'cowork.py')

function runtimeConfigPath() {
  if (process.env.COLAB_COWORK_CONFIG) return process.env.COLAB_COWORK_CONFIG
  const base = process.platform === 'win32'
    ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches')
      : process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  return join(base, 'google-colab-cowork', 'runtime-config.json')
}

function resolvePython() {
  try {
    const cfgPath = runtimeConfigPath()
    if (existsSync(cfgPath)) {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
      if (typeof cfg.pythonCommand === 'string' && cfg.pythonCommand.trim()) return cfg.pythonCommand.trim()
    }
  } catch { /* fallback to python */ }
  return 'python'
}

export const TOOLS = [
  {
    name: 'cowork_doctor',
    description: 'Check Google Colab Cowork readiness: Python, google-colab-cli, keyring, enabled Colab accounts, Google Drive model library folder, gdrive CLI, and enabled local output folders.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'cowork_colab_usage',
    description: 'Check compute unit (CU) balance, burn rate, and active instances for all enabled Colab accounts configured in Google Colab Cowork (skips disabled accounts).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'cowork_colab_run',
    description: 'Run a local Python training/inference script on an enabled Colab account. IMPORTANT: Colab local disk (/content) is EPHEMERAL and wiped on shutdown — store models/LoRAs/checkpoints in Google Drive (mount_drive=true -> COLAB_DRIVE_MODEL_DIR) and download final outputs to the configured local workspace (download=[...]) BEFORE teardown. ALWAYS auto-stops the VM and reports CU consumed + remaining balance unless keep=true.',
    inputSchema: {
      type: 'object',
      required: ['script'],
      properties: {
        script: { type: 'string', description: 'Local path to the Python script to run on Colab.' },
        account: { type: 'string', description: 'Optional enabled Colab account alias. If omitted, picks the enabled account with the highest CU balance and fewest active sessions.' },
        gpu: { type: 'string', enum: ['T4', 'L4', 'G4', 'A100', 'H100'], description: 'Optional GPU accelerator (omit for CPU).' },
        tpu: { type: 'string', enum: ['V5E1', 'V6E1'], description: 'Optional TPU accelerator.' },
        high_mem: { type: 'boolean', description: 'Request High-RAM machine shape (e.g. CPU High-RAM 51 GB).' },
        mount_drive: { type: 'boolean', description: 'Mount Google Drive at /content/drive and expose COLAB_DRIVE_MODEL_DIR pointing to the configured model library.' },
        upload: { type: 'array', items: { type: 'string' }, description: 'Extra local files to upload (LOCAL or LOCAL:/remote/path).' },
        download: { type: 'array', items: { type: 'string' }, description: 'Remote file paths to download into the configured local output folder after execution.' },
        out_dir: { type: 'string', description: 'Optional override for local download folder (defaults to first enabled local output root).' },
        keep: { type: 'boolean', description: 'Keep the runtime alive after completion (default false = mandatory auto-stop).' },
        dry_run: { type: 'boolean', description: 'Preview the planned commands without launching a runtime or spending CU.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'cowork_colab_stop',
    description: 'Stop a running Colab session (or all sessions) on an account and report the updated CU balance.',
    inputSchema: {
      type: 'object',
      required: ['account'],
      properties: {
        account: { type: 'string', description: 'Colab account alias.' },
        session: { type: 'string', description: 'Session name to stop.' },
        all: { type: 'boolean', description: 'Stop all active sessions on this account.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'cowork_drive_list',
    description: 'List files and subfolders in the configured Google Drive model library folder.',
    inputSchema: {
      type: 'object',
      properties: {
        subfolder: { type: 'string', description: 'Optional model library subfolder name (e.g. loras, checkpoints, vae).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'cowork_drive_init',
    description: 'Create missing standard model library subfolders (configured in driveSubfolders) inside the configured Google Drive folder.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'cowork_drive_upload',
    description: 'Upload a local model/LoRA/checkpoint/file into the configured Google Drive model library folder or subfolder (uses gdrive for large model files, orca drive upload for small files).',
    inputSchema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', description: 'Local file path to upload.' },
        subfolder: { type: 'string', description: 'Optional target subfolder name inside the model library (e.g. loras).' }
      },
      additionalProperties: false
    }
  }
]

function runCowork(args, timeoutMs = 120_000) {
  return new Promise(resolve => {
    execFile(resolvePython(), ['-B', COWORK_PY, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      timeout: timeoutMs,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', NO_COLOR: '1' }
    }, (error, stdout, stderr) => {
      const text = (stdout || '').trim() || (stderr || '').trim() || (error ? error.message : '')
      resolve({ ok: !error, text })
    })
  })
}

export async function invokeTool(name, input = {}) {
  const args = input && typeof input === 'object' ? input : {}
  if (name === 'cowork_doctor') return runCowork(['doctor', '--json'], 30_000)
  if (name === 'cowork_colab_usage') return runCowork(['status', '--json'], 60_000)
  if (name === 'cowork_colab_run') {
    if (typeof args.script !== 'string' || !args.script.trim()) {
      return { ok: false, text: JSON.stringify({ ok: false, error: 'Missing required argument: script' }) }
    }
    const cli = ['run-job', args.script.trim(), '--json']
    if (args.account) cli.push('--account', String(args.account))
    if (args.gpu) cli.push('--gpu', String(args.gpu))
    if (args.tpu) cli.push('--tpu', String(args.tpu))
    if (args.high_mem) cli.push('--high-mem')
    if (args.mount_drive) cli.push('--mount-drive')
    if (Array.isArray(args.upload)) {
      for (const item of args.upload) cli.push('--upload', String(item))
    }
    if (Array.isArray(args.download)) {
      for (const item of args.download) cli.push('--download', String(item))
    }
    if (args.out_dir) cli.push('--out-dir', String(args.out_dir))
    if (args.keep) cli.push('--keep')
    if (args.dry_run) cli.push('--dry-run')
    return runCowork(cli, args.dry_run ? 30_000 : 7_200_000)
  }
  if (name === 'cowork_colab_stop') {
    if (typeof args.account !== 'string' || !args.account.trim()) {
      return { ok: false, text: JSON.stringify({ ok: false, error: 'Missing required argument: account' }) }
    }
    const cli = ['stop', '--account', args.account.trim(), '--json']
    if (args.all) cli.push('--all')
    else if (args.session) cli.push('--session', String(args.session))
    else return { ok: false, text: JSON.stringify({ ok: false, error: 'Provide either session or all=true' }) }
    return runCowork(cli, 90_000)
  }
  if (name === 'cowork_drive_list') {
    const cli = ['drive-list', '--json']
    if (args.subfolder) cli.push('--subfolder', String(args.subfolder))
    return runCowork(cli, 30_000)
  }
  if (name === 'cowork_drive_init') return runCowork(['drive-init', '--json'], 60_000)
  if (name === 'cowork_drive_upload') {
    if (typeof args.file !== 'string' || !args.file.trim()) {
      return { ok: false, text: JSON.stringify({ ok: false, error: 'Missing required argument: file' }) }
    }
    const cli = ['drive-upload', args.file.trim(), '--json']
    if (args.subfolder) cli.push('--subfolder', String(args.subfolder))
    return runCowork(cli, 3_600_000)
  }
  return { ok: false, text: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }) }
}

export async function handleRpcMessage(message) {
  if (!message || typeof message !== 'object') return null
  const { id, method, params } = message
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO
      }
    }
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } }
  if (method === 'tools/call') {
    const toolName = params?.name
    const result = await invokeTool(toolName, params?.arguments)
    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: result.text }],
        isError: !result.ok
      }
    }
  }
  if (id === undefined) return null
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  }
}

function startStdioServer() {
  let buffer = Buffer.alloc(0)
  let useContentLength = false

  function writeMessage(payload) {
    const json = JSON.stringify(payload)
    if (useContentLength) {
      const bytes = Buffer.byteLength(json, 'utf8')
      process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`)
    } else {
      process.stdout.write(`${json}\n`)
    }
  }

  async function processMessage(raw) {
    try {
      const parsed = JSON.parse(raw)
      const response = await handleRpcMessage(parsed)
      if (response) writeMessage(response)
    } catch (error) {
      writeMessage({ jsonrpc: '2.0', id: null, error: { code: -32700, message: error instanceof Error ? error.message : 'Parse error' } })
    }
  }

  process.stdin.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const asText = buffer.toString('utf8')
      if (/^Content-Length:/i.test(asText)) {
        useContentLength = true
        const headerEnd = buffer.indexOf('\r\n\r\n')
        if (headerEnd < 0) break
        const header = buffer.subarray(0, headerEnd).toString('utf8')
        const match = header.match(/Content-Length:\s*(\d+)/i)
        if (!match) { buffer = buffer.subarray(headerEnd + 4); continue }
        const length = Number(match[1])
        const bodyStart = headerEnd + 4
        if (buffer.length < bodyStart + length) break
        const body = buffer.subarray(bodyStart, bodyStart + length).toString('utf8')
        buffer = buffer.subarray(bodyStart + length)
        void processMessage(body)
      } else {
        const nl = buffer.indexOf('\n')
        if (nl < 0) break
        const line = buffer.subarray(0, nl).toString('utf8').trim()
        buffer = buffer.subarray(nl + 1)
        if (line) void processMessage(line)
      }
    }
  })
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) startStdioServer()
