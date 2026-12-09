import { app, screen, type BrowserWindow, type Rectangle } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type WindowLayout = { bounds: Rectangle; maximized: boolean; pinned: boolean }
const layouts = new Map<string, WindowLayout>()
let loaded = false

/** 原子替换布局文件，避免异常退出留下不完整的 JSON。 */
function saveLayouts(): void {
  const file = join(app.getPath('userData'), 'window-layout.json')
  try {
    writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(layouts)), 'utf8')
    renameSync(file + '.tmp', file)
  } catch {
    // 用户目录无法写入时窗口仍可正常使用。
  }
}

/** 删除数据窗口配置时一起清除窗口布局。 */
export function forgetWindowLayout(key: string): void {
  if (layouts.delete(key)) saveLayouts()
}

/** 恢复各窗口独立的布局，断开的显示器沿用 Electron 的默认位置。 */
export function rememberWindowLayout(window: BrowserWindow, key: string): void {
  const file = join(app.getPath('userData'), 'window-layout.json')
  if (!loaded) {
    loaded = true
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      for (const [name, layout] of Object.entries<WindowLayout>(saved)) {
        if (
          layout?.bounds &&
          typeof layout.maximized === 'boolean' &&
          typeof layout.pinned === 'boolean'
        )
          layouts.set(name, layout)
      }
    } catch {
      // 首次启动或配置损坏时使用窗口默认值。
    }
  }
  const saved = layouts.get(key)
  if (saved) {
    const { x, y, width, height } = saved.bounds
    if ([x, y, width, height].every(Number.isSafeInteger) && width > 0 && height > 0) {
      const area = screen.getDisplayMatching(saved.bounds).workArea
      if (
        x < area.x + area.width &&
        x + width > area.x &&
        y < area.y + area.height &&
        y + height > area.y
      ) {
        const w = Math.min(width, area.width)
        const h = Math.min(height, area.height)
        window.setBounds({
          width: w,
          height: h,
          x: Math.max(area.x, Math.min(x, area.x + area.width - w)),
          y: Math.max(area.y, Math.min(y, area.y + area.height - h))
        })
      }
    }
    window.setAlwaysOnTop(saved.pinned)
    if (saved.maximized) window.maximize()
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  /** 合并尚未执行的延迟写入。 */
  const save = (): void => {
    clearTimeout(timer)
    saveLayouts()
  }
  /** 拖动时合并写入，窗口关闭时立即落盘。 */
  const capture = (): void => {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return
    layouts.set(key, {
      bounds: window.getNormalBounds(),
      maximized: window.isMaximized(),
      pinned: window.isAlwaysOnTop()
    })
    clearTimeout(timer)
    timer = setTimeout(save, 250)
  }
  window.on('move', capture)
  window.on('resize', capture)
  window.on('maximize', capture)
  window.on('unmaximize', capture)
  window.on('always-on-top-changed', capture)
  window.once('close', capture)
  window.once('closed', save)
}
