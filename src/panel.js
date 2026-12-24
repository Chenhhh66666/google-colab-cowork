/* Google Colab Cowork sidebar panel. Runs inside Orca's sandboxed HTML panel frame. */
;(function () {
  'use strict'

  var LINKS = {
    colab: 'https://colab.research.google.com/',
    storage: 'https://one.google.com/storage'
  }
  var KIND_LABEL = { video: '视频', audio: '音频', image: '图像', record: '记录', document: '文档' }
  var RECENT_KINDS = ['video', 'image', 'audio', 'record', 'document']
  var MEDIA_KINDS = { image: true, video: true, audio: true }
  var LIMIT_PRESETS = [24, 50, 100, 200]
  var AUTO_REFRESH_MS = 30000
  var UI_STATE_STORAGE_KEY = 'google-colab-cowork:ui-state:v1'

  var GUIDE_PROMPTS = [
    {
      title: 'Colab 训练 + Drive 模型库 + 本地回传 + 停机核账',
      text: '先查我已启用的 Colab 账号余额，挑最划算且空闲的账号开一台 T4 并挂载 Drive 模型库跑 train.py；新权重写回 Drive 模型库，最终成片和日志下载到本地产出目录，完成后立刻停机并汇报本次消耗与剩余 CU。'
    },
    {
      title: '模型 / LoRA 归档到 Google Drive 模型库',
      text: '把我本地的 style_lora.safetensors 上传到 Google Drive 模型库的 loras 子目录，并查看模型库各目录占用与账号剩余空间。'
    },
    {
      title: '环境巡检与算力推荐',
      text: '运行 Colab Cowork 环境自检，汇报已启用 Colab 账号的剩余 CU、活跃实例、Drive 模型库和本地多目录状态，并推荐本次最划算的机型。'
    }
  ]

  var ICON_ATTR = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
  var ICONS = {
    refresh: '<svg ' + ICON_ATTR + '><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
    chevron: '<svg ' + ICON_ATTR + '><polyline points="9 6 15 12 9 18"/></svg>',
    expand: '<svg ' + ICON_ATTR + '><polyline points="6 9 12 15 18 9"/></svg>',
    collapse: '<svg ' + ICON_ATTR + '><polyline points="18 15 12 9 6 15"/></svg>',
    external: '<svg ' + ICON_ATTR + '><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    chart: '<svg ' + ICON_ATTR + '><line x1="4" y1="20" x2="4" y2="12"/><line x1="10" y1="20" x2="10" y2="6"/><line x1="16" y1="20" x2="16" y2="14"/><line x1="21" y1="20" x2="21" y2="9"/></svg>',
    close: '<svg ' + ICON_ATTR + '><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    plus: '<svg ' + ICON_ATTR + '><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    trash: '<svg ' + ICON_ATTR + '><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
    folder: '<svg ' + ICON_ATTR + '><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
    key: '<svg ' + ICON_ATTR + '><circle cx="7.5" cy="15.5" r="4.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3"/></svg>',
    copy: '<svg ' + ICON_ATTR + '><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    check: '<svg ' + ICON_ATTR + '><polyline points="20 6 9 17 4 12"/></svg>',
    alert: '<svg ' + ICON_ATTR + '><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    spark: '<svg ' + ICON_ATTR + '><path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    image: '<svg ' + ICON_ATTR + '><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-4 4-3-3-6 6"/></svg>',
    film: '<svg ' + ICON_ATTR + '><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
    music: '<svg ' + ICON_ATTR + '><path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg>',
    file: '<svg ' + ICON_ATTR + '><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>'
  }

  var state = {
    snapshot: null,
    error: null,
    actionError: null,
    busy: false,
    showAll: false,
    open: { colab: false, drive: false, recent: false, local: false, guide: false },
    guideTouched: false,
    userTouchedUi: false,
    recentKind: 'all',
    customLimitInput: '',
    limitSaving: false,
    // Account management state
    addAccountOpen: false,
    addAccountForm: { alias: '', label: '', email: '', colabxPath: '', useBundled: true },
    accountSaving: {},
    accountBusy: false,
    accountError: null,
    confirmRemoveAccount: null,
    loginBanner: null,
    // Multi-root local workspace state
    manualRootOpen: false,
    manualRootForm: { path: '', label: '' },
    rootBusy: false,
    rootSaving: {},
    rootNotice: null,
    rootError: null,
    // Drive init state
    driveInitBusy: false,
    driveInitNotice: null,
    // Onboarding doctor & skills state
    doctor: null,
    doctorBusy: false,
    skillsBusy: false,
    skillsNotice: null,
    copiedKey: null,
    modal: null,
    modalActionError: null
  }
  var media = new Map()
  var loading = false

  // ---------- DOM helpers ----------
  function h(tag, props) {
    var node = document.createElement(tag)
    if (props) {
      Object.keys(props).forEach(function (key) {
        var value = props[key]
        if (value === null || value === undefined || value === false) return
        if (key === 'class') node.className = value
        else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
        else if (key === 'dataset') Object.assign(node.dataset, value)
        else if (key.indexOf('on') === 0 && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value)
        else if (key === 'text') node.textContent = value
        else if (key === 'value') node.value = value
        else if (key === 'checked') node.checked = Boolean(value)
        else if (value === true) node.setAttribute(key, '')
        else node.setAttribute(key, String(value))
      })
    }
    for (var i = 2; i < arguments.length; i++) append(node, arguments[i])
    return node
  }
  function append(node, child) {
    if (child === null || child === undefined || child === false) return
    if (Array.isArray(child)) { child.forEach(function (item) { append(node, item) }); return }
    node.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)))
  }
  function icon(name, extra) {
    var span = document.createElement('span')
    span.className = 'icon' + (extra ? ' ' + extra : '')
    span.setAttribute('aria-hidden', 'true')
    span.innerHTML = ICONS[name] || ''
    return span
  }
  function errText(error) {
    if (!error) return '操作失败'
    var code = typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
    var msg = typeof error === 'object' && typeof error.message === 'string' && error.message
      ? error.message.trim()
      : String(error).trim()
    if (code === 'invalid_params' || /^(?:input:\s*)?Invalid input$/i.test(msg)) {
      return '提交参数格式无效，请检查必填项后重试。'
    }
    if (code === 'timeout' || /^request timed out$/i.test(msg)) {
      return '操作超时，请稍后重试。'
    }
    if (code === 'unavailable') return '插件后台服务正在启动，请稍后重试。'
    if (code === 'consent_required') return '插件尚未启用或需要重新授权，请检查 Orca 插件设置。'
    if (code === 'capability_denied') return '插件缺少所需权限，请在 Orca 设置 → 插件中确认授权。'
    if (code === 'unknown_method') return '插件版本正在切换，请重新打开面板后重试。'
    if (code === 'too_large') return '返回数据超过限制，请缩小范围后重试。'
    if (code === 'cancelled') return '操作已取消。'
    return msg || '操作失败'
  }
  function plainJson(value) {
    if (value === undefined) return undefined
    return JSON.parse(JSON.stringify(value))
  }
  function requestWorker(name, input, options) {
    var cleanInput = input === undefined ? undefined : plainJson(input)
    if (options !== undefined) return orca.plugin.request(name, cleanInput, options)
    if (cleanInput !== undefined) return orca.plugin.request(name, cleanInput)
    return orca.plugin.request(name)
  }
  function copyText(text, key) {
    var done = function () {
      state.copiedKey = key
      render()
      setTimeout(function () {
        if (state.copiedKey === key) { state.copiedKey = null; render() }
      }, 1800)
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallbackCopy)
    } else fallbackCopy()
    function fallbackCopy() {
      try {
        var ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
        done()
      } catch (e) { /* clipboard unavailable */ }
    }
  }

  // ---------- Dual-layer UI state persistence (localStorage + worker ui-state.json) ----------
  function currentUiState() {
    return {
      open: {
        colab: Boolean(state.open.colab),
        drive: Boolean(state.open.drive),
        recent: Boolean(state.open.recent),
        local: Boolean(state.open.local),
        guide: Boolean(state.open.guide)
      },
      guideTouched: Boolean(state.guideTouched),
      recentKind: state.recentKind,
      showAll: Boolean(state.showAll)
    }
  }
  function applyUiState(saved) {
    if (!saved || typeof saved !== 'object' || !saved.open || typeof saved.open !== 'object') return false
    state.open = {
      colab: saved.open.colab === true,
      drive: saved.open.drive === true,
      recent: saved.open.recent === true,
      local: saved.open.local === true,
      guide: saved.open.guide === true
    }
    if (typeof saved.guideTouched === 'boolean') state.guideTouched = saved.guideTouched
    if (typeof saved.recentKind === 'string' && (saved.recentKind === 'all' || RECENT_KINDS.indexOf(saved.recentKind) >= 0)) {
      state.recentKind = saved.recentKind
    }
    if (typeof saved.showAll === 'boolean') state.showAll = saved.showAll
    return true
  }
  function readLocalUiState() {
    try {
      var raw = window.localStorage && window.localStorage.getItem(UI_STATE_STORAGE_KEY)
      if (!raw) return false
      return applyUiState(JSON.parse(raw))
    } catch (e) { return false }
  }
  function persistUiState() {
    var payload = currentUiState()
    try {
      if (window.localStorage) window.localStorage.setItem(UI_STATE_STORAGE_KEY, JSON.stringify(payload))
    } catch (e) { /* sandboxed storage unavailable */ }
    try {
      requestWorker('ui.setState', payload, { timeoutMs: 5000 }).catch(function () {})
    } catch (e) { /* worker unavailable */ }
  }
  function restoreWorkerUiState() {
    try {
      requestWorker('ui.getState', undefined, { timeoutMs: 5000 }).then(function (saved) {
        if (!saved || state.userTouchedUi) return
        if (applyUiState(saved)) {
          try {
            if (window.localStorage) window.localStorage.setItem(UI_STATE_STORAGE_KEY, JSON.stringify(currentUiState()))
          } catch (e) { /* ignore */ }
          render()
        }
      }).catch(function () {})
    } catch (e) { /* ignore */ }
  }

  // ---------- Formatting (kept in step with presentation.ts) ----------
  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || !isFinite(bytes) || bytes < 0) return '大小未知'
    if (bytes === 0) return '0 B'
    var units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
    var index = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1))
    return Number((bytes / Math.pow(1000, index)).toFixed(index > 0 ? 1 : 0)) + ' ' + units[index]
  }
  function enabledColabAccounts(colab) {
    return (colab.accounts || []).filter(function (a) { return a.enabled !== false })
  }
  function computeSummary(colab) {
    var activeAccounts = enabledColabAccounts(colab)
    var disabledCount = (colab.accounts || []).length - activeAccounts.length
    var enabledSet = {}
    activeAccounts.forEach(function (a) { enabledSet[a.alias] = true })
    var balances = activeAccounts.filter(function (a) { return a.balance !== null })
    var rates = activeAccounts.filter(function (a) { return a.rate !== null })
    var relevantGroups = (colab.sessionGroups || []).filter(function (g) {
      return !(colab.accounts && colab.accounts.length) || enabledSet[g.alias]
    })
    var sessions = []
    relevantGroups.forEach(function (g) { sessions = sessions.concat(g.sessions || []) })
    var active = activeAccounts.reduce(function (sum, account) {
      var count = sessions.filter(function (s) { return s.account === account.alias }).length
      return sum + Math.max(account.active || 0, count)
    }, 0)
    return {
      balance: balances.length ? balances.reduce(function (sum, a) { return sum + a.balance }, 0) : null,
      partial: balances.length < activeAccounts.length || Boolean(colab.error),
      rate: rates.length ? rates.reduce(function (sum, a) { return sum + a.rate }, 0) : null,
      active: activeAccounts.some(function (a) { return a.active !== null }) || relevantGroups.some(function (g) { return !g.error && enabledSet[g.alias] }) ? active : null,
      uncertain: Boolean(colab.error) || activeAccounts.some(function (a) { return a.active === null }) || relevantGroups.some(function (g) { return g.error }),
      sessions: sessions,
      enabledCount: activeAccounts.length,
      disabledCount: disabledCount
    }
  }
  function accountRemaining(account) {
    if (account.enabled === false) return { hours: null, unlimited: false, partial: false }
    if (account.balance === null || account.rate === null) return { hours: null, unlimited: false, partial: true }
    if (account.rate <= 0) return { hours: null, unlimited: true, partial: false }
    return { hours: account.balance / account.rate, unlimited: false, partial: false }
  }
  function estimateRemaining(colab) {
    var accounts = enabledColabAccounts(colab)
    if (!accounts.length) return { hours: null, unlimited: false, partial: (colab.accounts || []).length === 0 }
    if (Boolean(colab.error) || accounts.some(function (a) { return a.balance === null || a.rate === null })) {
      return { hours: null, unlimited: false, partial: true }
    }
    var balance = accounts.reduce(function (sum, a) { return sum + a.balance }, 0)
    var rate = accounts.reduce(function (sum, a) { return sum + a.rate }, 0)
    if (rate <= 0) return { hours: null, unlimited: true, partial: false }
    return { hours: balance / rate, unlimited: false, partial: false }
  }
  function formatDuration(hours) {
    if (hours === null || !isFinite(hours)) return '—'
    if (hours < 1) return '不足 1 小时'
    if (hours < 48) return '约 ' + (hours < 10 ? hours.toFixed(1) : Math.round(hours)) + ' 小时'
    var days = hours / 24
    if (days < 10) return '约 ' + days.toFixed(1) + ' 天'
    if (days < 365) return '约 ' + Math.round(days) + ' 天'
    return '约 ' + (days / 365).toFixed(1) + ' 年'
  }
  function accountTimeText(remaining) {
    if (remaining.unlimited) return '未在消耗'
    if (remaining.hours === null) return '剩余未知'
    return '剩余' + formatDuration(remaining.hours)
  }
  function shortDirectory(directory) {
    if (!directory) return '根目录'
    var parts = String(directory).split(/[\\/]/)
    if (parts.length <= 2) return parts.join(' / ')
    return parts[0] + ' / … / ' + parts[parts.length - 1]
  }
  function recentEntriesForKind(local, kind) {
    var limit = local.recentLimit || 24
    var base = local.recent || []
    if (kind === 'all') return base.slice(0, limit)
    var seen = {}
    var merged = []
    function push(entry) {
      if (!entry || entry.kind !== kind) return
      var key = (entry.rootIndex !== undefined ? entry.rootIndex : -1) + '\0' + entry.directory + '\0' + entry.name
      if (seen[key]) return
      seen[key] = true
      merged.push(entry)
    }
    base.forEach(push)
    var reserve = local.recentByKind && local.recentByKind[kind]
    if (Array.isArray(reserve)) reserve.forEach(push)
    merged.sort(function (a, b) {
      return (b.mtime - a.mtime) || (b.bytes - a.bytes) || String(a.name).localeCompare(String(b.name))
    })
    return merged.slice(0, limit)
  }
  function formatQuotaValue(quota, field) {
    var raw = field === 'trashUsed' ? quota.display && quota.display.trash : quota.display && quota.display[field]
    var match = raw && raw.match(/^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB|PB)$/i)
    if (!match) return formatBytes(quota[field])
    var units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
    var n = Number(match[1]), at = units.indexOf(match[2].toUpperCase())
    while (n >= 1024 && at < units.length - 1) { n /= 1024; at++ }
    return (at === 0 ? n : n.toFixed(1)) + ' ' + units[at]
  }
  function formatPercent(percent) {
    return percent > 0 && percent < 0.01 ? '<0.01%' : percent.toFixed(percent < 1 && percent > 0 ? 2 : 1) + '%'
  }
  function machineDetails(session) {
    var hardware = String(session.hardware || '').toUpperCase().replace(/[ _-]/g, '')
    var highRam = /HIGH[ -]?RAM|HIGH[ -]?MEM/i.test(session.shape || '')
    var model = session.hardware || session.variant || '型号未知'
    var specs = []
    if (hardware === 'CPU') {
      model = 'CPU'
      if (/^standard$/i.test(session.shape)) specs.push('2 vCPU', '12.7 GB RAM')
      else if (highRam) specs.push('8 vCPU', '51 GB RAM')
    } else if (/(?:^|TESLA|NVIDIA)T4(?:$|GPU)/.test(hardware)) {
      model = 'T4'; specs.push('15 GB VRAM')
    } else if (/(?:^|NVIDIA)L4(?:$|GPU)/.test(hardware)) {
      model = 'L4'; specs.push('22.5 GB VRAM', '53 GB RAM')
    } else if (hardware.indexOf('A100') >= 0) {
      model = 'A100'; specs.push(/80G/.test(hardware) ? '80 GB VRAM' : /40G/.test(hardware) ? '40 GB VRAM' : '40 / 80 GB VRAM（以分配为准）')
    } else if (hardware === 'G4' || hardware === 'NVIDIAG4') {
      model = 'G4'; specs.push('48 GB VRAM')
    } else if (hardware.indexOf('H100') >= 0) {
      model = 'H100'; specs.push('80 GB VRAM')
    } else if (/V5E1|V5LITEPOD1/.test(hardware)) {
      model = 'TPU v5e1'; specs.push('单芯片 TPU')
    } else if (/V6E1/.test(hardware)) {
      model = 'TPU v6e1'; specs.push('单芯片 TPU')
    }
    return { model: model, specs: specs, nominal: specs.length > 0 }
  }
  function relativeTime(ms) {
    var diff = Math.max(0, Date.now() - ms)
    var s = Math.floor(diff / 1000)
    if (s < 60) return s + '秒前'
    var m = Math.floor(s / 60)
    if (m < 60) return m + '分钟前'
    var hr = Math.floor(m / 60)
    if (hr < 24) return hr + '小时前'
    var d = Math.floor(hr / 24)
    if (d < 60) return d + '天前'
    return new Date(ms).toLocaleDateString('zh-CN')
  }
  function timeSpan(ms) {
    return h('span', { dataset: { at: String(ms) } }, relativeTime(ms))
  }
  function updateTimes() {
    document.querySelectorAll('[data-at]').forEach(function (node) {
      var at = Number(node.dataset.at)
      if (isFinite(at)) node.textContent = relativeTime(at)
    })
  }
  function resolveEntryRoot(local, entry) {
    if (entry.rootIndex !== undefined && Array.isArray(local.roots) && local.roots[entry.rootIndex]) {
      return local.roots[entry.rootIndex].path
    }
    return local.root || ''
  }
  function mediaPath(local, entry) {
    var root = resolveEntryRoot(local, entry)
    if (!root) return ''
    var sep = root.indexOf('\\') >= 0 ? '\\' : '/'
    var cleanRoot = root.replace(/[\\/]+$/, '')
    var parts = []
    if (entry.directory) parts = parts.concat(entry.directory.split(/[\\/]+/).filter(Boolean))
    parts.push(entry.name)
    return cleanRoot + sep + parts.join(sep)
  }
  function isUnconfiguredSnapshot(s) {
    if (!s) return false
    var noColab = s.colab.configured === false || (s.colab.accounts.length === 0 && s.colab.error && s.colab.error.indexOf('未配置') === 0)
    var noDrive = !s.drive.folderUrl && s.drive.quota.status === 'unconfigured'
    var noLocal = !(s.local.roots && s.local.roots.length) && !s.local.root
    return noColab && noDrive && noLocal
  }

  // ---------- Snapshot loading & actions ----------
  function acceptSnapshot(previous, next) {
    if (!previous) return true
    var before = previous.generation !== undefined ? previous.generation : previous.fetchedAt
    var after = next.generation !== undefined ? next.generation : next.fetchedAt
    return after > before || (after === before && !(next.refreshing && !previous.refreshing))
  }
  function receive(next, forceReplace) {
    if (!next) return
    if (!forceReplace && !acceptSnapshot(state.snapshot, next)) return
    state.snapshot = next
    state.error = next.error || null
    if (!state.guideTouched) {
      state.open.guide = isUnconfiguredSnapshot(next)
    }
    render()
  }
  async function load(force) {
    if (loading) return
    loading = true
    state.busy = true
    state.error = null
    render()
    try {
      var answer = await requestWorker('snapshot.get', force ? { force: true } : undefined, { timeoutMs: 95000 })
      receive(answer, Boolean(force))
    } catch (error) {
      state.error = errText(error)
    } finally {
      loading = false
      state.busy = false
      render()
    }
  }
  async function openLink(url) {
    state.actionError = null
    render()
    try {
      var result = await orca.shell.openExternal(url)
      if (!result.opened) { state.actionError = '链接未打开，可再次点击重试。'; render() }
    } catch (error) {
      state.actionError = errText(error)
      render()
    }
  }

  // ---------- Account management handlers ----------
  async function toggleAccount(alias, nextEnabled) {
    if (state.accountSaving[alias]) return
    state.accountSaving[alias] = true
    state.accountError = null
    render()
    try {
      var snap = await requestWorker('colab.toggleAccount', { alias: alias, enabled: Boolean(nextEnabled) }, { timeoutMs: 60000 })
      receive(snap, true)
    } catch (error) {
      state.accountError = errText(error)
    } finally {
      delete state.accountSaving[alias]
      render()
    }
  }
  async function submitAddAccount(startLogin) {
    if (state.accountBusy) return
    var f = state.addAccountForm
    var alias = String(f.alias || '').trim()
    if (!alias) { state.accountError = '请填写账号别名（例如 acc1、pro1）。'; render(); return }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(alias)) {
      state.accountError = '账号别名仅支持字母、数字、点、下划线和连字符（1–64 位），例如 acc1、pro1。'
      render()
      return
    }
    var colab = state.snapshot && state.snapshot.colab
    var needsPath = Boolean(colab && colab.configured === false)
    var canUseBundled = Boolean(colab && colab.canUseBundledColabx)
    var useBundled = Boolean(f.useBundled && canUseBundled)
    var colabxPath = String(f.colabxPath || '').trim()
    if (needsPath && !useBundled && !colabxPath) {
      state.accountError = canUseBundled
        ? '请填写 colabx.py 完整路径，或勾选使用插件内置 tools/colabx.py。'
        : '请填写 colabx.py 完整路径。'
      render()
      return
    }
    state.accountBusy = true
    state.accountError = null
    render()
    try {
      var payload = {
        alias: alias,
        driver: 'colabx',
        useBundledColabx: Boolean(f.useBundled),
        startLogin: Boolean(startLogin)
      }
      var label = String(f.label || '').trim()
      if (label) payload.label = label
      var email = String(f.email || '').trim()
      if (email) payload.email = email
      if (colabxPath && (!f.useBundled || !canUseBundled)) payload.colabxPath = colabxPath
      var res = await requestWorker('colab.addAccount', payload, { timeoutMs: 60000 })
      state.addAccountForm = { alias: '', label: '', email: '', colabxPath: '', useBundled: true }
      state.addAccountOpen = false
      state.open.colab = true
      state.userTouchedUi = true
      persistUiState()
      if (res && res.login) state.loginBanner = res.login
      if (res && res.snapshot) receive(res.snapshot, true)
    } catch (error) {
      state.accountError = errText(error)
    } finally {
      state.accountBusy = false
      render()
    }
  }
  async function removeAccount(alias) {
    if (state.accountSaving[alias]) return
    state.accountSaving[alias] = true
    state.accountError = null
    state.confirmRemoveAccount = null
    render()
    try {
      var snap = await requestWorker('colab.removeAccount', { alias: alias }, { timeoutMs: 60000 })
      receive(snap, true)
    } catch (error) {
      state.accountError = errText(error)
    } finally {
      delete state.accountSaving[alias]
      render()
    }
  }
  async function triggerLogin(alias) {
    state.accountError = null
    render()
    try {
      var res = await requestWorker('colab.login', { alias: alias }, { timeoutMs: 15000 })
      state.loginBanner = res
    } catch (error) {
      state.accountError = errText(error)
    }
    render()
  }

  // ---------- Multi-folder local workspace handlers ----------
  async function pickLocalFolders() {
    if (state.rootBusy) return
    state.rootBusy = true
    state.rootError = null
    state.rootNotice = null
    render()
    try {
      var picked = await requestWorker('local.pickFolders', undefined, { timeoutMs: 120000 })
      if (!picked.supported) {
        state.manualRootOpen = true
        state.rootError = picked.error || '当前环境不支持系统目录弹窗，请在下方手动输入路径。'
      } else if (picked.error) {
        state.rootError = picked.error
      } else if (!picked.cancelled && picked.paths && picked.paths.length) {
        var added = await requestWorker('local.addRoots', { paths: picked.paths }, { timeoutMs: 60000 })
        if (added && added.snapshot) receive(added.snapshot, true)
        state.open.local = true
        state.userTouchedUi = true
        persistUiState()
        state.rootNotice = added.added > 0
          ? ('已添加 ' + added.added + ' 个目录' + (added.skipped ? '（跳过 ' + added.skipped + ' 个重复）' : ''))
          : '所选目录已在列表中'
      }
    } catch (error) {
      state.rootError = errText(error)
    } finally {
      state.rootBusy = false
      render()
    }
  }
  async function submitManualRoot() {
    if (state.rootBusy) return
    var pathValue = String(state.manualRootForm.path || '').trim()
    if (!pathValue) { state.rootError = '请输入本地文件夹完整路径。'; render(); return }
    state.rootBusy = true
    state.rootError = null
    state.rootNotice = null
    render()
    try {
      var payload = { paths: [pathValue] }
      var labelValue = String(state.manualRootForm.label || '').trim()
      if (labelValue) payload.label = labelValue
      var res = await requestWorker('local.addRoots', payload, { timeoutMs: 60000 })
      state.manualRootForm = { path: '', label: '' }
      state.manualRootOpen = false
      state.open.local = true
      state.userTouchedUi = true
      persistUiState()
      if (res && res.snapshot) receive(res.snapshot, true)
      state.rootNotice = res.added > 0 ? '已添加产出物目录并刷新扫描' : '该目录已在列表中'
    } catch (error) {
      state.rootError = errText(error)
    } finally {
      state.rootBusy = false
      render()
    }
  }
  async function toggleLocalRoot(rootPath, nextEnabled) {
    if (state.rootSaving[rootPath]) return
    state.rootSaving[rootPath] = true
    state.rootError = null
    render()
    try {
      var snap = await requestWorker('local.toggleRoot', { path: rootPath, enabled: Boolean(nextEnabled) }, { timeoutMs: 60000 })
      receive(snap, true)
    } catch (error) {
      state.rootError = errText(error)
    } finally {
      delete state.rootSaving[rootPath]
      render()
    }
  }
  async function removeLocalRoot(rootPath) {
    if (state.rootSaving[rootPath]) return
    state.rootSaving[rootPath] = true
    state.rootError = null
    render()
    try {
      var snap = await requestWorker('local.removeRoot', { path: rootPath }, { timeoutMs: 60000 })
      receive(snap, true)
    } catch (error) {
      state.rootError = errText(error)
    } finally {
      delete state.rootSaving[rootPath]
      render()
    }
  }
  async function applyRecentLimit(limitValue) {
    var num = Math.round(Number(limitValue))
    if (!isFinite(num) || num < 5 || num > 200) {
      state.rootError = '展示条数需在 5–200 之间。'
      render()
      return
    }
    if (state.limitSaving) return
    state.limitSaving = true
    state.rootError = null
    render()
    try {
      var snap = await requestWorker('local.setRecentLimit', { limit: num }, { timeoutMs: 60000 })
      state.customLimitInput = ''
      receive(snap, true)
    } catch (error) {
      state.rootError = errText(error)
    } finally {
      state.limitSaving = false
      render()
    }
  }
  async function initDriveFolders() {
    if (state.driveInitBusy) return
    state.driveInitBusy = true
    state.driveInitNotice = null
    render()
    try {
      var res = await requestWorker('drive.initSubfolders', undefined, { timeoutMs: 60000 })
      var parts = []
      if (res.created && res.created.length) parts.push('新建 ' + res.created.join(' / '))
      if (res.existing && res.existing.length) parts.push('已存在 ' + res.existing.length + ' 个')
      if (res.failed && res.failed.length) parts.push('失败 ' + res.failed.length + ' 个')
      state.driveInitNotice = parts.join('；') || '目录已是最新'
    } catch (error) {
      state.driveInitNotice = '初始化失败：' + errText(error)
    } finally {
      state.driveInitBusy = false
      render()
    }
  }
  async function runDoctorCheck() {
    if (state.doctorBusy) return
    state.doctorBusy = true
    render()
    try {
      state.doctor = await requestWorker('cowork.doctor', undefined, { timeoutMs: 20000 })
    } catch (error) {
      state.skillsNotice = '环境检测失败：' + errText(error)
    } finally {
      state.doctorBusy = false
      render()
    }
  }
  async function installSkillsAction() {
    if (state.skillsBusy) return
    state.skillsBusy = true
    state.skillsNotice = null
    render()
    try {
      var res = await requestWorker('cowork.installSkills', undefined, { timeoutMs: 15000 })
      if (state.doctor) state.doctor.skillsStatus = res
      state.skillsNotice = '已安装 ' + (res.installedNow || []).join('、') + ' 到 ' + res.targetDir
    } catch (error) {
      state.skillsNotice = '安装失败：' + errText(error)
    } finally {
      state.skillsBusy = false
      render()
    }
  }

  // ---------- Media previews ----------
  function progressText(record) {
    if (!record) return '正在载入…'
    var total = record.total || 0
    var loaded = record.loaded || 0
    if (total > 0) return '正在载入 ' + formatBytes(Math.min(loaded, total)) + ' / ' + formatBytes(total)
    return loaded > 0 ? '正在载入 ' + formatBytes(loaded) : '正在载入…'
  }
  function updateProgress(path, record) {
    document.querySelectorAll('[data-progress-path]').forEach(function (node) {
      if (node.dataset.progressPath === path) node.textContent = progressText(record)
    })
  }
  function ensureMedia(path, sizeHint) {
    var existing = media.get(path)
    if (existing) return existing.promise
    var record = {
      status: 'loading', loaded: 0, total: typeof sizeHint === 'number' ? sizeHint : 0,
      listeners: new Set(), url: null, mime: '', error: null, promise: null
    }
    record.promise = (async function () {
      var parts = []
      var offset = 0
      var mime = ''
      for (;;) {
        var chunk = await requestWorker('preview.read', { path: path, offset: offset }, { timeoutMs: 30000 })
        mime = chunk.mime
        record.total = chunk.size
        if (chunk.data) {
          var bin = atob(chunk.data)
          var bytes = new Uint8Array(bin.length)
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          parts.push(bytes)
        }
        record.loaded = chunk.next
        updateProgress(path, record)
        if (chunk.done) break
        if (chunk.next <= offset) throw new Error('预览读取异常')
        offset = chunk.next
      }
      record.url = URL.createObjectURL(new Blob(parts, { type: mime }))
      record.mime = mime
      record.status = 'ready'
      return record
    })().catch(function (error) {
      record.status = 'error'
      record.error = errText(error)
      return record
    }).then(function (done) {
      done.listeners.forEach(function (fn) { try { fn(done) } catch (e) { /* detached node */ } })
      done.listeners.clear()
      if (state.modal && state.modal.path === path) renderModal()
      return done
    })
    media.set(path, record)
    return record.promise
  }
  function playBadge() {
    var badge = h('span', { class: 'play-badge' })
    badge.innerHTML = ICONS.play
    return badge
  }
  function placeholderIcon(kind) {
    return icon(kind === 'video' ? 'film' : kind === 'audio' ? 'music' : 'image', 'thumb-icon')
  }
  function fillThumb(node, record, kind, name) {
    if (!node || !node.isConnected) return
    node.replaceChildren()
    if (!record || record.status !== 'ready') {
      node.appendChild(placeholderIcon(kind))
      if (record && record.status === 'error') node.title = record.error || '无法预览'
      return
    }
    node.removeAttribute('title')
    if (kind === 'video') {
      var video = h('video', { muted: true, playsinline: true, preload: 'metadata', src: record.url, tabindex: '-1' })
      video.muted = true
      video.addEventListener('loadedmetadata', function () {
        try { video.currentTime = 0.05 } catch (e) { /* metadata not seekable yet */ }
      }, { once: true })
      node.appendChild(video)
      node.appendChild(playBadge())
    } else {
      node.appendChild(h('img', { src: record.url, alt: name || '' }))
    }
  }
  function hydrateThumbs() {
    document.querySelectorAll('[data-thumb-path]').forEach(function (node) {
      var path = node.dataset.thumbPath
      if (!path) return
      var kind = node.dataset.kind
      var name = node.dataset.name || ''
      var record = media.get(path)
      if (record && (record.status === 'ready' || record.status === 'error')) { fillThumb(node, record, kind, name); return }
      if (record) record.listeners.add(function (done) { fillThumb(node, done, kind, name) })
      else ensureMedia(path).then(function (done) { fillThumb(node, done, kind, name) })
    })
  }
  function openPreview(entry, path) {
    if (!path) return
    state.modal = { entry: entry, path: path }
    state.modalActionError = null
    document.body.classList.add('modal-open')
    renderModal()
    ensureMedia(path, entry.bytes)
  }
  function closeModal() {
    state.modal = null
    state.modalActionError = null
    renderModal()
  }
  async function openExternalMedia(path) {
    state.modalActionError = null
    try {
      await requestWorker('preview.open', { path: path })
    } catch (error) {
      state.modalActionError = errText(error)
    }
    renderModal()
  }
  function renderModal() {
    var root = document.getElementById('modal-root')
    var m = state.modal
    if (!m) {
      root.replaceChildren()
      document.body.classList.remove('modal-open')
      return
    }
    document.body.classList.add('modal-open')
    var entry = m.entry
    var record = media.get(m.path)
    var sourcePrefix = entry.rootLabel ? '[' + entry.rootLabel + '] ' : ''
    var head = h('div', { class: 'modal-head' },
      h('div', { class: 'modal-title' },
        h('div', { class: 'name', title: entry.name }, entry.name),
        h('div', { class: 'kind' }, KIND_LABEL[entry.kind] + ' · ' + sourcePrefix + shortDirectory(entry.directory))),
      h('button', { class: 'btn icon ghost modal-close', type: 'button', 'aria-label': '关闭预览', title: '关闭 (Esc)', onclick: closeModal }, icon('close')))
    var body
    if (!record || record.status === 'loading') {
      body = h('div', { class: 'modal-body' },
        h('div', { class: 'spinner', role: 'status', 'aria-label': '正在载入' }),
        h('div', { class: 'xs muted', dataset: { progressPath: m.path } }, progressText(record)))
    } else if (record.status === 'error') {
      body = h('div', { class: 'modal-body' },
        h('div', { class: 'callout warning' }, h('div', { class: 'title' }, '无法预览'), h('div', {}, record.error || '读取失败')))
    } else if (entry.kind === 'image') {
      body = h('div', { class: 'modal-body' }, h('img', { class: 'modal-media', src: record.url, alt: entry.name }))
    } else if (entry.kind === 'video') {
      var video = h('video', { class: 'modal-media', src: record.url, controls: true, autoplay: true, playsinline: true })
      var note = h('div', { class: 'xs muted', hidden: true }, '浏览器可能不支持该视频编码，可用“用默认应用打开”。')
      video.addEventListener('error', function () { note.hidden = false })
      body = h('div', { class: 'modal-body' }, video, note)
      setTimeout(function () { if (video.isConnected) video.play().catch(function () {}) }, 0)
    } else if (entry.kind === 'audio') {
      var audio = h('audio', { src: record.url, controls: true, autoplay: true })
      body = h('div', { class: 'modal-body' }, h('div', { class: 'audio-stage' }, h('div', { class: 'audio-art' }, icon('music')), audio))
      setTimeout(function () { if (audio.isConnected) audio.play().catch(function () {}) }, 0)
    } else {
      body = h('div', { class: 'modal-body' }, h('div', { class: 'xs muted' }, '此类型暂不支持内嵌预览。'))
    }
    var foot = h('div', { class: 'modal-foot' },
      h('div', { class: 'modal-meta', title: m.path }, formatBytes(entry.bytes) + ' · ' + sourcePrefix + shortDirectory(entry.directory)),
      h('div', { class: 'modal-actions' },
        state.modalActionError ? h('span', { class: 'xs tone-warning' }, state.modalActionError) : null,
        h('button', { class: 'btn sm outline', type: 'button', onclick: function () { openExternalMedia(m.path) } }, icon('external'), '用默认应用打开'),
        h('button', { class: 'btn sm', type: 'button', onclick: closeModal }, '关闭')))
    var backdrop = h('div', { class: 'modal-backdrop', onclick: function (event) { if (event.target === backdrop) closeModal() } },
      h('div', { class: 'modal-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': entry.name }, head, body, foot))
    root.replaceChildren(backdrop)
  }

  // ---------- UI Components ----------
  function collapsible(key, title, desc, bodyFn, onToggle) {
    var open = Boolean(state.open[key])
    return h('div', { class: 'col' },
      h('button', {
        class: 'collapse', type: 'button', 'aria-expanded': String(open),
        onclick: function () {
          state.open[key] = !open
          state.userTouchedUi = true
          if (onToggle) onToggle(state.open[key])
          persistUiState()
          render()
        }
      },
      h('span', { class: 'title-row' }, icon('chevron', 'chev'), title),
      desc ? h('span', { class: 'desc' }, desc) : null),
      open ? h('div', { class: 'collapse-body' }, bodyFn()) : null)
  }
  function badge(text, tone) {
    return h('span', { class: 'badge ' + (tone || 'neutral') }, text)
  }
  function toggleSwitch(checked, label, disabled, onClick) {
    return h('button', {
      class: 'switch',
      type: 'button',
      role: 'switch',
      'aria-checked': String(Boolean(checked)),
      'aria-label': label,
      title: checked ? '已启用，点击停用' : '已停用，点击启用',
      disabled: Boolean(disabled),
      onclick: onClick
    })
  }

  function renderAddAccountForm(colab) {
    var f = state.addAccountForm
    var needsPath = colab.configured === false
    var formChildren = [
      h('div', { class: 'row between' },
        h('span', { class: 'sm weight-semibold' }, '添加新 Colab 账号'),
        h('span', { class: 'pill-tag' }, '驱动：colabx')),
      h('div', { class: 'field' },
        h('label', { class: 'field-label', for: 'acc-alias' }, '账号别名（必填，用于 colabx 标识）'),
        h('input', {
          id: 'acc-alias', class: 'input', type: 'text', placeholder: '例如 acc1、render-gpu',
          value: f.alias,
          oninput: function (e) { state.addAccountForm.alias = e.target.value }
        })),
      h('div', { class: 'field-grid' },
        h('div', { class: 'field' },
          h('label', { class: 'field-label', for: 'acc-label' }, '显示标签（可选）'),
          h('input', {
            id: 'acc-label', class: 'input', type: 'text', placeholder: '例如 主力号 / 备用号',
            value: f.label,
            oninput: function (e) { state.addAccountForm.label = e.target.value }
          })),
        h('div', { class: 'field' },
          h('label', { class: 'field-label', for: 'acc-email' }, '邮箱备注（可选）'),
          h('input', {
            id: 'acc-email', class: 'input', type: 'text', placeholder: 'demo@example.com',
            value: f.email,
            oninput: function (e) { state.addAccountForm.email = e.target.value }
          })))
    ]
    if (needsPath) {
      if (colab.canUseBundledColabx) {
        formChildren.push(h('label', { class: 'checkbox-row' },
          h('input', {
            type: 'checkbox', checked: f.useBundled,
            onchange: function (e) { state.addAccountForm.useBundled = e.target.checked; render() }
          }),
          '自动启用插件内置 tools/colabx.py（推荐）'))
      }
      if (!f.useBundled || !colab.canUseBundledColabx) {
        formChildren.push(h('div', { class: 'field' },
          h('label', { class: 'field-label', for: 'acc-colabx' }, 'colabx.py 完整路径'),
          h('input', {
            id: 'acc-colabx', class: 'input', type: 'text', placeholder: '例如 C:\\tools\\colabx.py',
            value: f.colabxPath,
            oninput: function (e) { state.addAccountForm.colabxPath = e.target.value }
          })))
      }
    }
    if (state.accountError) {
      formChildren.push(h('div', { class: 'xs tone-danger' }, state.accountError))
    }
    formChildren.push(h('div', { class: 'row wrap' },
      h('button', {
        class: 'btn sm solid', type: 'button', disabled: state.accountBusy,
        onclick: function () { submitAddAccount(true) }
      }, icon('key'), state.accountBusy ? '保存中…' : '保存并启动授权'),
      h('button', {
        class: 'btn sm outline', type: 'button', disabled: state.accountBusy,
        onclick: function () { submitAddAccount(false) }
      }, '仅保存'),
      h('button', {
        class: 'btn sm ghost', type: 'button', disabled: state.accountBusy,
        onclick: function () { state.addAccountOpen = false; state.accountError = null; render() }
      }, '取消')))
    formChildren.push(h('div', { class: 'row between' },
      h('span', { class: 'xs muted' }, '前置依赖：pip install google-colab-cli keyring'),
      h('button', {
        class: 'btn xs ghost', type: 'button',
        onclick: function () { copyText('pip install google-colab-cli keyring', 'pip-colab') }
      }, icon(state.copiedKey === 'pip-colab' ? 'check' : 'copy'), state.copiedKey === 'pip-colab' ? '已复制' : '复制')))
    return h('div', { class: 'subform' }, formChildren)
  }

  function renderSessionsBlock(colab, summary) {
    var sessions = summary.sessions || []
    var groupErrors = (colab.sessionGroups || []).filter(function (g) { return g.error })
    var activeCount = summary.active || 0
    var effectiveCount = Math.max(sessions.length, activeCount)
    var countText = effectiveCount > 0 ? effectiveCount + ' 个运行中' : '空闲'
    var blockChildren = [
      h('div', { class: 'sessions-head' },
        h('span', { class: 'sessions-title' }, '活跃会话'),
        h('span', { class: 'pill-tag ' + (effectiveCount > 0 ? 'success' : '') }, countText))
    ]
    if (sessions.length) {
      blockChildren.push(h('div', { class: 'session-list' }, sessions.map(function (session) {
        if (session.inferred) {
          var rateNote = typeof session.rate === 'number' ? '当前消耗 ' + session.rate.toFixed(2) + ' CU/h' : '实例正在运行'
          return h('div', { class: 'session-card busy' },
            h('div', { class: 'row between' },
              h('span', { class: 'sm weight-semibold truncate', title: session.name }, session.name),
              h('span', { class: 'row', style: { gap: '4px' } }, badge('运行中', 'warning'))),
            h('div', { class: 'xs muted truncate' }, rateNote + ' · 机型与脚本详情将在下次刷新补齐'))
        }
        var machine = machineDetails(session)
        var isBusy = session.status === 'BUSY' || session.status === 'RUNNING'
        var statusText = session.status === 'BUSY' ? '运行中'
          : session.status === 'RUNNING' ? '运行中'
            : session.status === 'ACTIVE' ? '活跃'
              : (session.status || '活跃')
        var statusLabel = (session.stale || colab.stale ? '缓存 · ' : '') + statusText
        var metaParts = [session.account]
        if (machine.specs.length) metaParts.push(machine.specs.join(' · '))
        else if (session.shape) metaParts.push(session.shape)
        if (session.endpoint) metaParts.push(session.endpoint)
        return h('div', { class: 'session-card' + (isBusy ? ' busy' : '') },
          h('div', { class: 'row between' },
            h('span', { class: 'sm weight-semibold truncate', title: session.name }, session.name),
            h('span', { class: 'row', style: { gap: '4px' } },
              badge(machine.model, 'accent'),
              badge(statusLabel, isBusy ? 'warning' : 'neutral'))),
          h('div', { class: 'xs muted truncate', title: metaParts.join(' · ') }, metaParts.join(' · ')),
          session.running ? h('div', { class: 'xs tone-warning truncate', title: session.running }, '正在执行 · ' + session.running) : null)
      })))
    } else if (activeCount > 0) {
      blockChildren.push(h('div', { class: 'session-card busy' },
        h('div', { class: 'row between' },
          h('span', { class: 'sm weight-semibold' }, '检测到 ' + activeCount + ' 个活跃实例'),
          badge('同步中', 'warning')),
        h('div', { class: 'xs muted' }, '正在拉取机型与脚本详情，可稍后点击刷新。')))
    } else {
      blockChildren.push(h('div', { class: 'sessions-empty' },
        h('span', {}, '当前无运行中会话'),
        summary.uncertain ? h('span', { class: 'tone-warning' }, '部分状态待确认') : null))
    }
    groupErrors.forEach(function (g) {
      var hasFallback = (g.sessions || []).length > 0
      blockChildren.push(h('div', { class: 'xs ' + (hasFallback ? 'muted' : 'tone-warning') },
        hasFallback ? (g.alias + ' 详情暂缓更新（' + g.error + '），已保留当前会话显示') : (g.alias + ' 会话：' + g.error)))
    })
    return h('div', { class: 'sessions-section' }, blockChildren)
  }

  function renderColab(colab, summary) {
    var totalAccounts = (colab.accounts || []).length
    var allDisabled = totalAccounts > 0 && summary.enabledCount === 0
    var zeroAccounts = totalAccounts === 0
    var remaining = estimateRemaining(colab)

    var statusTone = colab.stale ? 'warning'
      : allDisabled ? 'neutral'
        : zeroAccounts && colab.configured === false ? 'neutral'
          : summary.active ? 'success'
            : (summary.uncertain || summary.active === null) ? 'warning' : 'neutral'
    var statusText = colab.stale ? '缓存状态'
      : allDisabled ? '全部已停用'
        : zeroAccounts && colab.configured === false ? '待添加账号'
          : summary.active ? '实例活跃'
            : (summary.uncertain || summary.active === null) ? '部分状态待确认' : '全部空闲'

    var duration = allDisabled ? '—' : remaining.unlimited ? '无消耗' : formatDuration(remaining.hours)
    var balanceSub = allDisabled ? '全部账号已停用'
      : zeroAccounts ? '添加账号后自动统计 CU'
        : 'CU · ' + summary.enabledCount + ' 个启用' + (summary.disabledCount ? ' · ' + summary.disabledCount + ' 停用' : '')
    var hint = allDisabled ? '打开下方任一账号开关即可恢复同步'
      : zeroAccounts ? '支持多账号并行调度与独立开关'
        : remaining.unlimited ? '当前没有消耗算力的实例'
          : remaining.hours !== null ? '按当前 ' + (summary.rate || 0).toFixed(2) + ' CU/h 持续使用'
            : remaining.partial && summary.enabledCount ? '部分启用账号数据未知，暂无法估算' : '速率未知，暂无法估算'

    var children = [
      h('div', { class: 'card-head' }, h('h2', {}, 'Colab 算力'), badge(statusText, statusTone)),
      h('div', { class: 'stats' },
        h('div', { class: 'stat' },
          h('div', { class: 'label' }, summary.partial && !allDisabled && !zeroAccounts ? '已知余额' : '可用余额'),
          h('div', { class: 'value' }, summary.balance === null ? '—' : summary.balance.toFixed(2)),
          h('div', { class: 'sub' }, balanceSub)),
        h('div', { class: 'stat accent' },
          h('div', { class: 'label' }, '预计剩余时长'),
          h('div', { class: 'value' }, duration),
          h('div', { class: 'sub' }, hint)))
    ]

    // Dedicated always-visible Active Sessions block (strictly separated from Account Management)
    if (!zeroAccounts) {
      children.push(renderSessionsBlock(colab, summary))
    } else if (!state.open.colab) {
      children.push(h('div', { class: 'empty' },
        h('div', { class: 'title' }, '尚未配置 Colab 账号'),
        h('div', {}, '添加一个或多个 Colab 账号即可查看 CU 余额，并交由 Orca 自动选卡训练。'),
        h('button', {
          class: 'btn sm solid', type: 'button',
          onclick: function () {
            state.open.colab = true
            state.addAccountOpen = true
            state.userTouchedUi = true
            persistUiState()
            render()
          }
        }, icon('plus'), '添加首个 Colab 账号')))
    }

    if (colab.error && !(zeroAccounts && colab.configured === false)) {
      children.push(h('div', { class: 'xs tone-warning' }, colab.error))
    }

    var accountDesc = totalAccounts === 0
      ? '点击展开添加账号与授权'
      : summary.enabledCount + ' 个启用' + (summary.disabledCount ? ' · ' + summary.disabledCount + ' 个停用' : '') + ' · 开关与新增管理'

    children.push(collapsible('colab', '账号管理', accountDesc, function () {
      var rows = []
      if (state.accountError && !state.addAccountOpen) {
        rows.push(h('div', { class: 'xs tone-danger' }, state.accountError))
      }
      if (totalAccounts === 0 && !state.addAccountOpen) {
        rows.push(h('div', { class: 'empty' },
          h('div', { class: 'title' }, '暂无 Colab 账号'),
          h('div', {}, '点击下方「添加新账号」绑定你的首个 Google Colab 账号。')))
      }
      if (totalAccounts > 0) {
        rows.push(h('div', { class: 'account-list' }, (colab.accounts || []).map(function (a) {
          var isEnabled = a.enabled !== false
          var rem = accountRemaining(a)
          var saving = Boolean(state.accountSaving[a.alias])
          var title = a.label ? a.label + ' (' + a.alias + ')' : a.alias
          var subtitle = !isEnabled
            ? (a.email ? a.email + ' · ' : '') + '已停用 · 跳过拉取'
            : a.unauthenticated
              ? '未授权登录 · 点击右侧授权'
              : (a.email ? a.email + ' · ' : '') + (a.active === null ? '实例未知' : a.active + ' 实例') + ' · ' +
                (a.rate === null ? '速率未知' : a.rate.toFixed(2) + ' CU/h') + ' · ' + accountTimeText(rem)
          var confirming = state.confirmRemoveAccount === a.alias
          var controls = []
          if (!isEnabled) {
            controls.push(h('span', { class: 'pill-tag' }, '已停用'))
          } else if (a.unauthenticated) {
            controls.push(h('button', {
              class: 'btn xs outline', type: 'button',
              onclick: function () { triggerLogin(a.alias) }
            }, icon('key'), '授权'))
          } else {
            controls.push(badge(a.balance === null ? '未知' : a.balance.toFixed(2) + ' CU', 'accent'))
          }
          controls.push(toggleSwitch(isEnabled, (isEnabled ? '停用账号 ' : '启用账号 ') + a.alias, saving, function () {
            toggleAccount(a.alias, !isEnabled)
          }))
          if (confirming) {
            controls.push(h('button', {
              class: 'btn xs solid', type: 'button', disabled: saving,
              onclick: function () { removeAccount(a.alias) }
            }, '确认'))
            controls.push(h('button', {
              class: 'btn xs ghost', type: 'button',
              onclick: function () { state.confirmRemoveAccount = null; render() }
            }, '取消'))
          } else {
            controls.push(h('button', {
              class: 'btn icon danger-ghost', type: 'button',
              'aria-label': '移除账号 ' + a.alias,
              title: '从列表移除（不删除本机凭据库令牌）',
              disabled: saving,
              onclick: function () { state.confirmRemoveAccount = a.alias; render() }
            }, icon('trash')))
          }
          return h('div', { class: 'account-row' + (isEnabled ? '' : ' disabled') },
            h('div', { class: 'col grow' },
              h('div', { class: 'row', style: { gap: '5px' } },
                h('span', { class: 'sm weight-medium truncate', title: title }, title),
                a.unauthenticated && isEnabled ? h('span', { class: 'pill-tag warning' }, '待登录') : null),
              h('div', { class: 'xs muted truncate', title: subtitle }, subtitle)),
            h('div', { class: 'account-controls' }, controls))
        })))
      }

      if (state.loginBanner) {
        var lb = state.loginBanner
        rows.push(h('div', { class: 'callout accent' },
          h('div', { class: 'row between' },
            h('span', { class: 'title' }, lb.launched ? '已启动交互授权窗口' : '请执行授权命令'),
            h('button', {
              class: 'btn icon ghost', type: 'button', 'aria-label': '关闭提示',
              onclick: function () { state.loginBanner = null; render() }
            }, icon('close'))),
          h('div', { class: 'xs' }, lb.note),
          h('div', { class: 'code-line' }, lb.command),
          h('div', { class: 'row' },
            h('button', {
              class: 'btn xs outline', type: 'button',
              onclick: function () { copyText(lb.command, 'login-cmd') }
            }, icon(state.copiedKey === 'login-cmd' ? 'check' : 'copy'), state.copiedKey === 'login-cmd' ? '已复制' : '复制命令'),
            h('button', {
              class: 'btn xs solid', type: 'button',
              onclick: function () { load(true) }
            }, icon('refresh'), '授权完成，刷新'))))
      }

      // Add new account entry directly below account list (collapsed by default)
      if (state.addAccountOpen) {
        rows.push(renderAddAccountForm(colab))
      } else {
        rows.push(h('button', {
          class: 'btn sm outline full', type: 'button',
          onclick: function () { state.addAccountOpen = true; state.accountError = null; render() }
        }, icon('plus'), '添加新账号'))
      }

      return rows
    }))

    children.push(h('div', { class: 'row between' },
      h('div', { class: 'xs muted' }, colab.fetchedAt ? timeSpan(colab.fetchedAt) : ''),
      h('button', { class: 'btn sm ghost', type: 'button', onclick: function () { openLink(LINKS.colab) } }, icon('external'), 'Colab 面板')))
    return h('div', { class: 'card accent' }, children)
  }

  function renderDrive(drive) {
    var quota = drive.quota
    var percent = quota.used !== null && quota.limit !== null && quota.limit > 0 ? quota.used / quota.limit * 100 : null
    var folders = drive.folders || []
    var children = [
      h('div', { class: 'card-head' },
        h('h2', {}, 'Google Drive'),
        drive.folderUrl ? h('button', { class: 'btn sm ghost', type: 'button', onclick: function () { openLink(drive.folderUrl) } }, icon('external'), '打开模型库') : null)
    ]
    if (quota.status === 'ready') {
      children.push(h('div', { class: 'row between end' },
        h('div', { class: 'col' },
          h('div', { class: 'xs muted' }, '账号已用空间' + (quota.display ? ' · 约' : '')),
          h('div', { class: 'stat-value', style: { fontSize: '18px', fontWeight: '700', lineHeight: '1.25' } },
            formatQuotaValue(quota, 'used') + (quota.limit !== null ? ' / ' + formatQuotaValue(quota, 'limit') : ' · 总额未知'))),
        quota.stale ? badge('保留上次值', 'warning') : percent !== null ? badge('已用 ' + formatPercent(percent), 'accent') : badge('已连接', 'accent')))
      if (percent !== null) {
        children.push(h('div', { class: 'progress', role: 'progressbar', 'aria-label': '已使用 ' + formatPercent(percent), 'aria-valuenow': String(Math.round(Math.min(100, percent))) },
          h('div', { style: { width: Math.min(100, percent) + '%' } })))
      }
    } else {
      children.push(h('div', { class: 'soft' },
        h('div', { class: 'row between' },
          h('span', { class: 'sm weight-medium' }, '账号已用空间'),
          badge(quota.status === 'login' ? '待登录' : quota.status === 'unconfigured' ? '未配置' : '等待首次成功', 'warning')),
        h('div', { class: 'xs muted' }, quota.error || '配额暂不可用，可稍后刷新。')))
    }
    children.push(h('div', { class: 'soft' },
      h('div', { class: 'row between' },
        h('div', { class: 'col grow' },
          h('div', { class: 'sm weight-semibold' }, drive.folder),
          h('div', { class: 'xs muted' }, drive.error && !drive.stale ? '模型库列表暂不可用（在设置填入 Drive 文件夹 ID）'
            : (drive.sizePartial ? '至少 ' : '') + formatBytes(drive.libraryBytes !== undefined ? drive.libraryBytes : drive.listedBytes) + ' · ' + folders.length + ' 个模型目录' + (drive.stale ? ' · 含缓存统计' : ''))),
        h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': '查看 Google 存储空间', title: '查看 Google 存储空间', onclick: function () { openLink(LINKS.storage) } }, icon('chart')))))
    if (quota.stale) children.push(h('div', { class: 'xs tone-warning' }, (quota.error || '本次未能更新配额。') + ' 显示上次成功值，可稍后刷新。'))
    if (drive.error && drive.folderUrl) children.push(h('div', { class: 'xs tone-warning' }, drive.error))
    children.push(collapsible('drive', '模型库与配额明细', '分目录占用 · 文件 · 配额账号', function () {
      var rows = []
      if (drive.shareNote) rows.push(h('div', { class: 'xs muted' }, drive.shareNote))
      if (drive.folderUrl) {
        rows.push(h('div', { class: 'row between wrap' },
          h('span', { class: 'xs muted' }, '模型权重长期存放在 Drive，Colab 运行时挂载复用'),
          h('button', {
            class: 'btn xs outline', type: 'button', disabled: state.driveInitBusy,
            onclick: initDriveFolders
          }, icon('folder'), state.driveInitBusy ? '初始化中…' : '初始化标准子目录')))
        if (state.driveInitNotice) rows.push(h('div', { class: 'xs tone-accent' }, state.driveInitNotice))
      }
      if (folders.length) {
        rows.push(h('div', { class: 'col' }, h('div', { class: 'xs weight-semibold muted' }, '分目录占用'),
          folders.map(function (folder) {
            var row = h('div', { class: 'col' },
              h('div', { class: 'row between' },
                h('span', { class: 'sm truncate' }, folder.name),
                h('span', { class: 'xs muted' }, (folder.error && !folder.stale ? '暂不可用'
                  : (folder.partial ? '至少 ' : '') + formatBytes(folder.bytes) + ' · ' + folder.files + ' 个文件' + (folder.stale ? ' · 缓存' : '')))))
            if (folder.error) row.appendChild(h('div', { class: 'xs tone-warning' }, folder.error))
            return row
          })))
      }
      rows.push(h('div', { class: 'sep' }))
      rows.push(h('div', { class: 'col' }, h('div', { class: 'xs weight-semibold muted' }, '模型库文件' + (drive.account ? ' · ' + drive.account : '')),
        !drive.entries.length ? h('div', { class: 'xs muted' }, drive.error ? '本次未能读取文件列表。' : '模型库为空。')
          : drive.entries.slice(0, 12).map(function (entry) {
            return h('div', { class: 'row between' },
              h('div', { class: 'col grow' },
                h('div', { class: 'sm truncate' }, entry.name),
                h('div', { class: 'xs muted' }, entry.kind === 'folder' ? '文件夹' : formatBytes(entry.bytes))),
              entry.id ? h('button', {
                class: 'btn icon ghost', type: 'button', 'aria-label': '打开 ' + entry.name, title: '打开 ' + entry.name,
                onclick: function () { openLink('https://drive.google.com/' + (entry.kind === 'folder' ? 'drive/folders/' : 'file/d/') + encodeURIComponent(entry.id)) }
              }, icon('external')) : null)
          }),
        (drive.entries.length > 12 || drive.hasMore) ? h('div', { class: 'xs muted' }, '更多文件请打开模型库查看。') : null))
      rows.push(h('div', { class: 'sep' }))
      rows.push(h('div', { class: 'col' },
        quota.account ? h('div', { class: 'xs muted truncate' }, '配额账号：' + quota.account) : null,
        quota.driveUsed !== null ? h('div', { class: 'xs muted' }, '其中 Drive ' + formatBytes(quota.driveUsed)) : null,
        quota.trashUsed !== null ? h('div', { class: 'xs muted' }, '回收站 ' + formatQuotaValue(quota, 'trashUsed')) : null,
        quota.fetchedAt ? h('div', { class: 'xs muted' }, '配额更新于 ', timeSpan(quota.fetchedAt)) : null,
        h('div', { class: 'xs muted' }, '只统计已列出文件；有分页、嵌套目录或大小缺失时标记“至少”。')))
      return rows
    }))
    return h('div', { class: 'card' }, children)
  }

  function emptyState(title, desc) {
    return h('div', { class: 'empty' },
      icon('file', 'thumb-icon'),
      h('div', { class: 'title' }, title),
      desc ? h('div', {}, desc) : null)
  }
  function thumbFor(entry, path) {
    if (entry.kind === 'image' || entry.kind === 'video') {
      var node = h('div', { class: 'thumb', dataset: { thumbPath: path, kind: entry.kind, name: entry.name } })
      node.appendChild(placeholderIcon(entry.kind))
      return node
    }
    if (entry.kind === 'audio') {
      return h('div', { class: 'thumb' }, icon('music', 'thumb-icon'), playBadge())
    }
    return h('div', { class: 'kind-tile' }, KIND_LABEL[entry.kind])
  }
  function renderRecent(local) {
    var limit = local.recentLimit || 24
    var kind = state.recentKind
    var kindLabel = kind === 'all' ? '' : KIND_LABEL[kind]
    var allRecords = recentEntriesForKind(local, 'all')
    var filtered = recentEntriesForKind(local, kind)
    var all = state.showAll
    var visible = filtered.slice(0, all ? filtered.length : 5)
    var multiRoots = Array.isArray(local.roots) && local.roots.filter(function (r) { return r.enabled }).length > 1
    var desc = kind === 'all'
      ? local.scannedProjects + ' 个项目 · ' + allRecords.length + ' 条记录 · 上限 ' + limit + ' 条'
      : local.scannedProjects + ' 个项目 · ' + kindLabel + ' ' + filtered.length + ' 条 · 上限 ' + limit + ' 条'

    return collapsible('recent', '最近产出与任务', desc, function () {
      var rows = []
      if (local.error && (local.roots && local.roots.length)) rows.push(h('div', { class: 'xs tone-warning' }, local.error))

      // Category filter pills (counts backed by per-kind reserve pool!)
      rows.push(h('div', { class: 'filters' },
        ['all'].concat(RECENT_KINDS).map(function (option) {
          var selected = kind === option
          var count = recentEntriesForKind(local, option).length
          return h('button', {
            class: 'btn xs ' + (selected ? 'solid' : 'outline'), type: 'button', 'aria-pressed': String(selected),
            onclick: function () {
              state.recentKind = option
              state.showAll = false
              state.userTouchedUi = true
              persistUiState()
              render()
            }
          }, (option === 'all' ? '全部' : KIND_LABEL[option]) + ' ' + count)
        })))

      // Configurable recent limit selector (presets + custom 5-200)
      rows.push(h('div', { class: 'limit-bar' },
        h('span', { class: 'xs muted' }, '显示条数'),
        h('div', { class: 'limit-presets' },
          LIMIT_PRESETS.map(function (preset) {
            var active = limit === preset
            return h('button', {
              class: 'btn xs ' + (active ? 'solid' : 'outline'),
              type: 'button',
              disabled: state.limitSaving,
              'aria-pressed': String(active),
              onclick: function () { if (!active) applyRecentLimit(preset) }
            }, String(preset))
          }),
          h('input', {
            class: 'input compact-num',
            type: 'number',
            min: '5',
            max: '200',
            placeholder: String(limit),
            'aria-label': '自定义显示条数（5-200）',
            value: state.customLimitInput,
            oninput: function (e) { state.customLimitInput = e.target.value },
            onkeydown: function (e) { if (e.key === 'Enter' && state.customLimitInput) applyRecentLimit(state.customLimitInput) }
          }),
          h('button', {
            class: 'btn xs outline', type: 'button',
            disabled: state.limitSaving || !state.customLimitInput,
            onclick: function () { applyRecentLimit(state.customLimitInput) }
          }, '应用'))))

      if (allRecords.length === 0 && filtered.length === 0) {
        rows.push(emptyState('暂无最近产出', '添加本地产出目录后，视频、图像、音频与任务记录会自动聚合显示。'))
      } else if (filtered.length === 0) {
        rows.push(emptyState('暂无' + kindLabel + '产出', '当前扫描范围内没有' + kindLabel + '文件，可切换到其他类型查看。'))
      } else {
        rows.push(h('div', { class: 'recent-list' }, visible.map(function (entry) {
          var path = mediaPath(local, entry)
          var clickable = Boolean(MEDIA_KINDS[entry.kind] && path)
          var rowProps = { class: 'recent-row' + (clickable ? ' clickable' : '') }
          if (clickable) {
            rowProps.role = 'button'
            rowProps.tabindex = '0'
            rowProps['aria-label'] = '预览 ' + entry.name
            rowProps.onclick = function () { openPreview(entry, path) }
            rowProps.onkeydown = function (event) {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPreview(entry, path) }
            }
          }
          return h('div', rowProps,
            thumbFor(entry, path),
            h('div', { class: 'recent-main' },
              h('div', { class: 'recent-top' },
                h('span', { class: 'recent-name', title: entry.name }, entry.name),
                h('span', { class: 'recent-time' }, timeSpan(entry.mtime))),
              h('div', { class: 'recent-meta' },
                multiRoots && entry.rootLabel ? h('span', { class: 'pill-tag' }, entry.rootLabel) : null,
                h('span', { class: 'truncate' }, shortDirectory(entry.directory) + ' · ' + formatBytes(entry.bytes)))))
        })))
      }
      if (local.warning) rows.push(h('div', { class: 'xs tone-warning' }, local.warning))
      if (local.limited) rows.push(h('div', { class: 'xs muted' }, '显示本次扫描范围内的最近记录'))
      if (filtered.length > 5) {
        rows.push(h('button', {
          class: 'btn ghost sm', type: 'button',
          onclick: function () {
            state.showAll = !all
            state.userTouchedUi = true
            persistUiState()
            render()
          }
        }, icon(all ? 'collapse' : 'expand'), all ? '收起记录' : '查看全部 ' + filtered.length + ' 条'))
      }
      return rows
    })
  }

  function renderLocal(local) {
    var roots = Array.isArray(local.roots) && local.roots.length
      ? local.roots
      : (local.root ? [{ path: local.root, label: local.root, enabled: true, folderCount: local.folderCount, scannedProjects: local.scannedProjects, recentCount: (local.recent || []).length }] : [])
    var enabledCount = roots.filter(function (r) { return r.enabled }).length
    var desc = roots.length === 0
      ? '未配置 · 点击添加本地产出目录'
      : roots.length === 1
        ? roots[0].label + ' · ' + local.folderCount + ' 个文件夹' + (roots[0].enabled ? '' : '（已停用）')
        : '已启用 ' + enabledCount + ' / 共 ' + roots.length + ' 个目录 · ' + local.folderCount + ' 个文件夹'

    return collapsible('local', '本地工作区（多目录管理）', desc, function () {
      var rows = []
      var pickerSupported = local.pickerSupported !== false

      rows.push(h('div', { class: 'row wrap' },
        pickerSupported ? h('button', {
          class: 'btn sm solid', type: 'button', disabled: state.rootBusy,
          onclick: pickLocalFolders
        }, icon('folder'), state.rootBusy ? '选择中…' : '选择文件夹（可多选）') : null,
        h('button', {
          class: 'btn sm outline', type: 'button', disabled: state.rootBusy,
          onclick: function () { state.manualRootOpen = !state.manualRootOpen; state.rootError = null; render() }
        }, icon('plus'), state.manualRootOpen ? '收起输入' : '手动输入路径')))

      if (state.rootNotice) rows.push(h('div', { class: 'xs tone-ok' }, state.rootNotice))
      if (state.rootError) rows.push(h('div', { class: 'xs tone-danger' }, state.rootError))

      if (state.manualRootOpen) {
        rows.push(h('div', { class: 'subform' },
          h('div', { class: 'field' },
            h('label', { class: 'field-label', for: 'root-path-input' }, '产出物文件夹完整路径'),
            h('input', {
              id: 'root-path-input', class: 'input', type: 'text', placeholder: '例如 D:\\AIGC-Outputs 或 ~/AIGC-Outputs',
              value: state.manualRootForm.path,
              oninput: function (e) { state.manualRootForm.path = e.target.value }
            })),
          h('div', { class: 'field' },
            h('label', { class: 'field-label', for: 'root-label-input' }, '简短标签（可选，默认取末级目录名）'),
            h('input', {
              id: 'root-label-input', class: 'input', type: 'text', placeholder: '例如 视频成片 / 训练日志',
              value: state.manualRootForm.label,
              oninput: function (e) { state.manualRootForm.label = e.target.value }
            })),
          h('div', { class: 'row' },
            h('button', { class: 'btn sm solid', type: 'button', disabled: state.rootBusy, onclick: submitManualRoot }, '添加目录'),
            h('button', { class: 'btn sm ghost', type: 'button', onclick: function () { state.manualRootOpen = false; render() } }, '取消'))))
      }

      if (roots.length === 0) {
        rows.push(emptyState('尚未添加本地产出目录', '点击上方「选择文件夹」可连续添加多个目录，Colab 产出的成片、图像与日志会统一汇总展示。'))
      } else {
        rows.push(h('div', { class: 'root-list' }, roots.map(function (root) {
          var saving = Boolean(state.rootSaving[root.path])
          var meta = !root.enabled
            ? '已停用 · 跳过扫描'
            : root.error
              ? '读取失败：' + root.error
              : root.folderCount + ' 个子目录 · ' + root.recentCount + ' 条近期产出'
          return h('div', { class: 'root-row' + (root.enabled ? '' : ' disabled') },
            h('div', { class: 'col grow' },
              h('div', { class: 'row', style: { gap: '5px' } },
                h('span', { class: 'sm weight-medium truncate', title: root.label }, root.label),
                !root.enabled ? h('span', { class: 'pill-tag' }, '已停用') : null),
              h('div', { class: 'xs muted truncate', title: root.path }, root.path),
              h('div', { class: 'xs ' + (root.error ? 'tone-warning' : 'muted') }, meta)),
            h('div', { class: 'root-controls' },
              toggleSwitch(root.enabled, (root.enabled ? '停用目录 ' : '启用目录 ') + root.label, saving, function () {
                toggleLocalRoot(root.path, !root.enabled)
              }),
              h('button', {
                class: 'btn icon danger-ghost', type: 'button',
                'aria-label': '移除目录 ' + root.label,
                title: '从工作区移除（不会删除硬盘文件）',
                disabled: saving,
                onclick: function () { removeLocalRoot(root.path) }
              }, icon('trash'))))
        })))
      }

      if (local.folders && local.folders.length) {
        rows.push(h('div', { class: 'sep' }))
        rows.push(h('div', { class: 'xs weight-semibold muted' }, '最近活跃子目录'))
        local.folders.forEach(function (folder) {
          rows.push(h('div', { class: 'xs muted truncate' }, (roots.length > 1 && folder.rootLabel ? '[' + folder.rootLabel + '] ' : '') + folder.name))
        })
      }
      return rows
    })
  }

  function renderGuide() {
    return collapsible('guide', '快速上手与 Colab 训练指南', '临时盘警告 · 三段式分工 · 配套 Skills & 一句话指令', function () {
      var rows = []

      // Prominent ephemeral disk warning (Requirement B)
      rows.push(h('div', { class: 'callout warning' },
        h('div', { class: 'row', style: { gap: '5px' } },
          icon('alert'),
          h('span', { class: 'title' }, '使用前必读：Colab 机器磁盘是临时的！')),
        h('div', {}, 'Google Colab 实例的 /content 目录在断开、超时或停机后会彻底清空。绝不要把模型权重或重要产物只留在 Colab 里！')))

      // Three-tier storage division
      rows.push(h('div', { class: 'tier-grid' },
        h('div', { class: 'tier-card' },
          h('div', { class: 'tier-title tone-accent' }, '1. Drive 模型库'),
          h('div', { class: 'tier-desc' }, '长期存放大模型、LoRA、VAE、Checkpoint，训练新权重立刻写回。')),
        h('div', { class: 'tier-card' },
          h('div', { class: 'tier-title tone-warning' }, '2. Colab 纯算力'),
          h('div', { class: 'tier-desc' }, '按性价比选 CPU/T4/L4/A100，挂载 Drive 跑任务，跑完立刻停机核账。')),
        h('div', { class: 'tier-card' },
          h('div', { class: 'tier-title tone-ok' }, '3. 本地多目录'),
          h('div', { class: 'tier-desc' }, '停机前把成片、图片与日志回传本地目录，侧边栏即刻预览。'))))

      // Environment check & companion skills install bar
      var skillsInstalled = state.doctor && state.doctor.skillsStatus && state.doctor.skillsStatus.allInstalled
      rows.push(h('div', { class: 'row wrap' },
        h('button', {
          class: 'btn sm outline', type: 'button', disabled: state.doctorBusy,
          onclick: runDoctorCheck
        }, icon('refresh', state.doctorBusy ? 'spin' : ''), state.doctorBusy ? '检测中…' : '检测本机环境'),
        h('button', {
          class: 'btn sm ' + (skillsInstalled ? 'outline' : 'solid'), type: 'button', disabled: state.skillsBusy,
          onclick: installSkillsAction
        }, icon(skillsInstalled ? 'check' : 'spark'), state.skillsBusy ? '安装中…' : skillsInstalled ? '已安装配套 Skills（重装）' : '一键安装配套 Skills')))

      if (state.skillsNotice) {
        rows.push(h('div', { class: 'xs tone-accent' }, state.skillsNotice))
      }

      if (state.doctor && Array.isArray(state.doctor.checks)) {
        rows.push(h('div', { class: 'doctor-list' }, state.doctor.checks.map(function (c) {
          return h('div', { class: 'doctor-item' },
            h('div', { class: 'col grow' },
              h('div', { class: 'weight-medium' }, c.label),
              h('div', { class: 'xs muted' }, c.detail),
              c.hint ? h('div', { class: 'xs tone-accent' }, c.hint) : null),
            h('span', { class: 'pill-tag ' + (c.ok ? 'success' : c.optional ? '' : 'warning') }, c.ok ? '就绪' : c.optional ? '可选' : '待配置'))
        })))
      }

      rows.push(h('ol', { class: 'step-list' },
        h('li', {}, h('strong', {}, '添加并开关 Colab 账号：'), '展开上方「账号管理 → + 添加新账号」，一键授权登录，右侧开关可按需停用/启用。'),
        h('li', {}, h('strong', {}, '绑定 Drive 模型库：'), '在 Orca 设置填入 Drive 文件夹 ID，可一键初始化 loras / checkpoints 等子目录。'),
        h('li', {}, h('strong', {}, '多选本地产出目录：'), '在「本地工作区」点「选择文件夹」添加多个目录，并在「最近产出」调节 24/50/100/200 条数上限。'),
        h('li', {}, h('strong', {}, '让 Orca 直接开跑：'), '在 Orca 设置 → MCP 服务器 → From plugins 启用 colab-cowork，并点上方安装配套 Skills，即可一句话调度训练与存模型。')))

      rows.push(h('div', { class: 'col' },
        h('div', { class: 'xs weight-semibold muted' }, '直接对 Orca 说的示范指令（点击复制）'),
        GUIDE_PROMPTS.map(function (item, idx) {
          var key = 'prompt-' + idx
          return h('div', { class: 'prompt-card' },
            h('div', { class: 'row between' },
              h('span', { class: 'xs weight-semibold' }, item.title),
              h('button', {
                class: 'btn xs ghost', type: 'button',
                onclick: function () { copyText(item.text, key) }
              }, icon(state.copiedKey === key ? 'check' : 'copy'), state.copiedKey === key ? '已复制' : '复制')),
            h('div', { class: 'prompt-text' }, item.text))
        })))

      return rows
    }, function (opened) {
      state.guideTouched = true
      if (opened && !state.doctor && !state.doctorBusy) runDoctorCheck()
    })
  }

  // ---------- Main render ----------
  function render() {
    var app = document.getElementById('app')
    if (!app) return
    var s = state.snapshot
    var loadingNow = state.busy
    var updating = Boolean(s && s.refreshing)
    var children = []
    children.push(h('div', { class: 'top' },
      h('div', { class: 'titles' },
        h('div', { class: 'eyebrow' }, 'Google Colab Cowork'),
        h('h1', {}, '算力与创作进度')),
      h('button', {
        class: 'btn sm outline', type: 'button', disabled: loadingNow || updating,
        onclick: function () { load(true) }
      }, icon('refresh', loadingNow || updating ? 'spin' : ''), loadingNow ? '读取中' : updating ? '更新中' : '刷新')))
    if (s && (updating || s.cached)) {
      children.push(h('div', { class: 'page-note' },
        updating ? '已显示缓存 · 正在后台更新…' : '显示缓存数据', ' · ', timeSpan(s.fetchedAt)))
    } else if (!s && !loadingNow) {
      children.push(h('div', { class: 'page-note' }, '模型在 Drive · 算力在 Colab · 产出在本地'))
    }
    if (state.error) {
      children.push(h('div', { class: 'callout warning' },
        h('div', { class: 'title' }, s ? '刷新失败，保留上次数据' : '暂时无法加载'),
        h('div', {}, state.error)))
    }
    if (state.actionError) {
      children.push(h('div', { class: 'callout warning' },
        h('div', { class: 'title' }, '打开链接'),
        h('div', {}, state.actionError)))
    }
    if (!s && loadingNow) {
      children.push(h('div', { class: 'skeleton-box' },
        h('div', { class: 'weight-medium' }, '首次同步创作资源'),
        h('div', { class: 'xs muted' }, '同步完成后会保存缓存，下次打开直接显示。'),
        h('div', { class: 'skeleton line', style: { width: '42%' } }),
        h('div', { class: 'skeleton block' })))
    }
    if (s) {
      var summary = computeSummary(s.colab)
      var unconfigured = isUnconfiguredSnapshot(s)
      if (unconfigured) {
        children.push(h('div', { class: 'section-box guide-box' }, renderGuide()))
      }
      children.push(renderColab(s.colab, summary))
      children.push(renderDrive(s.drive))
      children.push(h('div', { class: 'section-box' }, renderRecent(s.local)))
      children.push(h('div', { class: 'section-box' }, renderLocal(s.local)))
      if (!unconfigured) {
        children.push(h('div', { class: 'section-box guide-box' }, renderGuide()))
      }
    }
    app.replaceChildren.apply(app, children)
    hydrateThumbs()
    updateTimes()
  }

  function setup() {
    readLocalUiState()
    orca.plugin.on('snapshot.updated', function (next) { receive(next, false) })
    setInterval(function () {
      if (document.visibilityState !== 'hidden' && !loading) load(false)
    }, AUTO_REFRESH_MS)
    setInterval(updateTimes, 15000)
    window.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && state.modal) closeModal()
    })
    restoreWorkerUiState()
    load(false)
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup)
  else setup()
})()
