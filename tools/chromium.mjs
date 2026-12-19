import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

// The Windows headless shell can expose navigator.gpu without an adapter.
// Full Chromium provides D3D12. Chrome also ships Dawn's SwiftShader backend.
export function launchChromium({ gpu = true, software = false, args: extra = [] } = {}) {
  const args = [...extra]
  let channel = process.env.PLAYWRIGHT_CHANNEL
  if (gpu) {
    args.push('--enable-unsafe-webgpu')
    if (process.platform === 'linux') args.push('--enable-features=Vulkan')
    if (process.platform === 'win32' && !channel) {
      const chrome = join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe')
      channel = software && existsSync(chrome) ? 'chrome' : 'chromium'
    }
  }
  if (software) {
    args.push('--enable-unsafe-swiftshader', '--use-angle=swiftshader')
    if (gpu) args.push('--use-vulkan=swiftshader', '--disable-vulkan-surface', '--use-webgpu-adapter=swiftshader')
  }
  return chromium.launch({ channel, args })
}
