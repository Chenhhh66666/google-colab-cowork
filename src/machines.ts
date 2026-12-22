import type { ColabSession } from './protocol'

/** Nominal allocations supplied for this dashboard; never presented as a live probe. */
export function machineDetails(session: Pick<ColabSession, 'hardware' | 'shape' | 'variant'>) {
  const hardware = session.hardware.toUpperCase().replace(/[ _-]/g, '')
  const highRam = /HIGH[ -]?RAM|HIGH[ -]?MEM/i.test(session.shape)
  let model = session.hardware || session.variant || '型号未知'
  const specs: string[] = []
  if (hardware === 'CPU') {
    model = 'CPU'
    if (/^standard$/i.test(session.shape)) specs.push('2 vCPU', '12.7 GB RAM')
    else if (highRam) specs.push('8 vCPU', '51 GB RAM')
  } else if (/(?:^|TESLA|NVIDIA)T4(?:$|GPU)/.test(hardware)) {
    model = 'T4'; specs.push('15 GB VRAM')
  } else if (/(?:^|NVIDIA)L4(?:$|GPU)/.test(hardware)) {
    model = 'L4'; specs.push('22.5 GB VRAM', '53 GB RAM')
  } else if (hardware.includes('A100')) {
    model = 'A100'
    specs.push(/80G/.test(hardware) ? '80 GB VRAM' : /40G/.test(hardware) ? '40 GB VRAM' : '40 / 80 GB VRAM（以分配为准）')
  } else if (hardware === 'G4' || hardware === 'NVIDIAG4') {
    model = 'G4'; specs.push('48 GB VRAM')
  } else if (hardware.includes('H100')) {
    model = 'H100'; specs.push('80 GB VRAM')
  } else if (/V5E1|V5LITEPOD1/.test(hardware)) {
    model = 'TPU v5e1'; specs.push('单芯片 TPU')
  } else if (/V6E1/.test(hardware)) {
    model = 'TPU v6e1'; specs.push('单芯片 TPU')
  }
  return { model, specs, nominal: specs.length > 0 }
}

/** Keep only an execution filename, never code, arguments, or a complete local path. */
export function executionFile(status: string): string | undefined {
  const match = status.match(/\bexec\((.+?)\)/i)
  if (!match) return undefined
  const name = match[1].replace(/^["']|["']$/g, '').split(/[\\/]/).pop()?.trim()
  return name && /^[^\s<>|:()]{1,160}\.(?:py|ipynb|sh|bat|cmd)$/i.test(name) ? name : undefined
}
