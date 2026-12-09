// Real production renderer and Worker; simulated serial IPC, no hardware is opened.
import { app, BrowserWindow } from 'electron'
import * as electronRuntime from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import assert from 'node:assert/strict'
import NodeModule, { createRequire } from 'node:module'
import { checkLissajousAnalysis } from './lissajous-analysis-ui'

const root = process.cwd()
const moduleRequire = createRequire(path.join(root, 'package.json'))
const Module = NodeModule as unknown as { _load: (name: string, ...args: unknown[]) => unknown }
const load = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron')
    return {
      ...electronRuntime,
      BrowserWindow: class extends BrowserWindow {
        constructor(options: Electron.BrowserWindowConstructorOptions) {
          super({
            ...options,
            webPreferences: {
              ...options.webPreferences,
              offscreen: true,
              backgroundThrottling: false
            }
          })
        }
      }
    }
  if (name === 'serialport')
    return {
      SerialPort: class {
        static async list() {
          return [{ path: 'COM991', manufacturer: 'XY QA' }]
        }
      }
    }
  return load.call(this, name, ...args)
}
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('in-process-gpu')
const profile = fs.mkdtempSync(path.join(root, '.tmp', 'ui-smoke', 'xy-qa-'))
app.setPath('appData', profile)
app.setPath('userData', profile)
app.getAppPath = () => root
BrowserWindow.prototype.show = function () {
  /* Keep isolated QA hidden. */
}
const errors: string[] = []
app.on('web-contents-created', (_event, contents) => {
  contents.setBackgroundThrottling(false)
  contents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message)
  })
})
moduleRequire(path.join(root, 'out/main/index.js'))
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(fn: () => unknown | Promise<unknown>, description: string, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await fn()) return
    await delay(50)
  }
  throw new Error(`XY UI timed out: ${description}`)
}
const deadline = setTimeout(() => app.exit(1), 85000)
app.whenReady().then(async () => {
  try {
    await until(() => BrowserWindow.getAllWindows().length, 'main window')
    const window = BrowserWindow.getAllWindows()[0]
    window.setSize(1400, 1000)
    window.setOpacity(0)
    window.setSkipTaskbar(true)
    // Offscreen rendering keeps deterministic frames without desktop occlusion or focus changes.
    const run = (source: string) => window.webContents.executeJavaScript(source)
    await until(() => run('Boolean(document.querySelector("#workspace-tab-xy"))'), 'workspace tabs')
    await run(`localStorage.setItem('serialflow.serialConfigs', JSON.stringify([{id:1,name:'XY QA',path:'COM991',baudRate:115200,dataBits:8,stopBits:1,parity:'none',plotEnabled:false,framing:{mode:'raw'}}]));
      localStorage.setItem('serialflow.interactionCacheEntries','10');
      localStorage.setItem('serialflow.lissajous',JSON.stringify({source:'simulation',windowSeconds:0,capacity:100000,sampleRate:50000}));`)
    const reloaded = new Promise<void>((resolve) =>
      window.webContents.once('did-finish-load', () => resolve())
    )
    window.webContents.reload()
    await reloaded
    await until(() => run('Boolean(document.querySelector("#workspace-tab-xy"))'), 'reloaded tabs')
    await run(`document.querySelector('#workspace-tab-xy').click()`)
    await until(
      () => run('Boolean(document.querySelector("[data-testid=xy-run]:not(:disabled)"))'),
      'worker ready'
    )
    await delay(250)
    const input = async (selector: string, value: number) => {
      await run(`(() => { const el=document.querySelector(${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(String(value))});
        el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); })()`)
    }
    const metric = (name: string) =>
      run(`document.querySelector('[data-metric="${name}"]').textContent`)
    const count = async () => Number(String(await metric('有效采样点')).replaceAll(',', ''))
    await run(`document.querySelector('#xy-settings-tab-reference').click()`)
    // Four editable presets and phase/amplitude slider changes must not apply the reference implicitly.
    for (const preset of ['line', 'circle', 'ellipse', 'lobes']) {
      await run(`document.querySelector('[data-preset="参考-${preset}"]').click()`)
    }
    await run(`document.querySelector('[data-preset="参考-circle"]').click()`)
    await input('#参考-ax', 1.1)
    assert(
      await run(
        `document.querySelector('.xy-settings').textContent.includes('当前比较仍使用锁定参考')`
      )
    )
    await run(`document.querySelector('[data-testid=xy-apply-reference]').click()`)
    await until(
      () => run(`JSON.parse(localStorage.getItem('serialflow.lissajous')).reference.ax===1.1`),
      'locked reference saved'
    )
    await run(`document.querySelector('[data-preset="参考-circle"]').click()`)
    await until(
      () => run(`Number(document.querySelector('#参考-ax').value) === 1`),
      'circle parameter preview'
    )
    await run(`document.querySelector('[data-testid=xy-apply-reference]').click()`)
    await delay(250)
    await run(`document.querySelector('#xy-settings-tab-signal').click()`)
    assert(
      await run(
        `document.querySelector('#xy-settings-reference').hidden && !document.querySelector('#xy-settings-signal').hidden`
      ),
      'settings categories show one editor at a time'
    )
    const initialHeight = await run(`document.querySelector('.xy-canvas-wrap').clientHeight`)
    // Sample generation is independent of rendering and reaches the full raw ring capacity.
    await run(`window.xyDelays=[]; window.xyLast=performance.now(); window.xyTimer=setInterval(()=>{const now=performance.now();window.xyDelays.push(now-window.xyLast-20);window.xyLast=now},20);
      document.querySelector('[data-testid=xy-run]').click()`)
    await until(async () => (await count()) === 100000, '100,000 raw samples')
    assert.equal(
      await run(`document.querySelector('.xy-canvas-wrap').clientHeight`),
      initialHeight,
      'samples and overview notices never resize the plot'
    )
    assert(
      Number(await metric('平均轨迹偏差')) < 1e-12,
      'ideal simulation matches the analytical reference'
    )
    assert.match(await metric('平均轨迹偏差'), /^\d+\.\d{4}$/)
    assert.match(await metric('最大轨迹偏差'), /^\d+\.\d{4}$/)
    assert.match(await metric('容差内占比'), /^\d+\.\d{4}%$/)
    await run(`window.xyDragStep=0;window.xyDragTimer=setInterval(()=>{
      const el=document.querySelector('[aria-label="模拟Y 振幅滑条"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,String(1-Math.min(++window.xyDragStep,120)/120*.4));
      el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
      if(window.xyDragStep>=120)clearInterval(window.xyDragTimer);
    },10)`)
    await delay(700)
    assert(
      Number(await metric('最大轨迹偏差')) > 0.02,
      'continuous drag reaches the Worker before the pointer stops'
    )
    await delay(850)
    assert.equal(
      await count(),
      100000,
      'live parameter edits preserve the raw ring and logical clock'
    )
    assert(Number(await metric('最大轨迹偏差')) > 0.1, 'live edits morph the running trajectory')
    const beforeFreeze = await count()
    await run(`document.querySelector('[data-testid=xy-freeze]').click()`)
    await delay(350)
    assert.equal(await count(), beforeFreeze)
    const frozenFrame = await run(`document.querySelector('.xy-canvas-wrap canvas').dataset.frame`)
    await delay(150)
    assert.equal(
      await run(`document.querySelector('.xy-canvas-wrap canvas').dataset.frame`),
      frozenFrame,
      'frozen canvas does no repeated painting'
    )
    await run(`document.querySelector('[data-testid=xy-freeze]').click()`)
    await run(`document.querySelector('#workspace-tab-interaction').click()`)
    await delay(100)
    const hiddenFrame = await run(`document.querySelector('.xy-canvas-wrap canvas').dataset.frame`)
    await delay(200)
    assert.equal(
      await run(`document.querySelector('.xy-canvas-wrap canvas').dataset.frame`),
      hiddenFrame,
      'hidden tab stops rendering'
    )
    await run(
      `document.querySelector('#workspace-tab-xy').click(); document.querySelector('[data-testid=xy-run]').click()`
    )
    await delay(100)
    const performanceReport = await run(
      `(() => {clearInterval(window.xyTimer); const d=window.xyDelays.sort((a,b)=>a-b); return {mainTimerP95Ms:d[Math.floor(d.length*.95)], mainTimerMaxMs:Math.max(...d), workerRenderMs:Number(document.querySelector('.xy-canvas-wrap canvas').dataset.renderMs), samples:document.querySelector('[data-metric="有效采样点"]').textContent, backend:document.querySelector('.xy-status').textContent} })()`
    )
    assert(performanceReport.mainTimerP95Ms < 120, 'main-thread event loop remains responsive')
    assert(performanceReport.workerRenderMs < 150, 'bounded XY frame completes')
    // Serial mode is independent of the old plotEnabled flag and handles split/coalesced lines.
    await run(
      `(() => {const el=document.querySelector('[aria-label="XY 数据源"]'); el.value='serial';el.dispatchEvent(new Event('change',{bubbles:true}))})()`
    )
    await run(
      `(() => {const el=document.querySelector('[aria-label="XY 接收串口"]'); el.value='COM991';el.dispatchEvent(new Event('change',{bubbles:true}))})()`
    )
    await delay(250)
    await run(`document.querySelector('[data-testid=xy-run]').click()`)
    const send = (text: string) =>
      window.webContents.send('serial:data', {
        path: 'COM991',
        chunks: [new Uint8Array(Buffer.from(text))]
      })
    send('X=1.1,Y=')
    await delay(30)
    send('0\nX=0,Y=1.1\nX=5\nX=-1.1,Y=0\n')
    await until(async () => (await count()) === 3, 'serial paired samples')
    assert(Math.abs(Number(await metric('平均轨迹偏差')) - 0.1) < 1e-10)
    assert.equal(await metric('容差内占比'), '0.0000%')
    assert.equal(
      await run(`document.querySelector('.xy-canvas-wrap').clientHeight`),
      initialHeight,
      'partial-cycle warning remains inside the overview'
    )
    assert(await run(`document.querySelector('.xy-stat-foot').textContent.includes('无效帧 1')`))
    // A production IPC burst keeps exact raw counts and ring bounds while logs remain bounded.
    const burst = Array.from(
      { length: 100000 },
      (_, i) => `X=${Math.sin(i * 0.01)},Y=${Math.cos(i * 0.01)}\n`
    ).join('')
    for (let offset = 0; offset < burst.length; offset += 262144) {
      send(burst.slice(offset, offset + 262144))
      await delay(10)
    }
    await until(async () => (await count()) === 100000, 'serial burst raw ring capacity')
    const serialBurstSamples = await count()
    assert(Number(await metric('平均轨迹偏差')) < 1e-12)
    assert(
      await run(
        `Array.from(document.querySelectorAll('.xy-overview [data-metric],.xy-overview td,.xy-stat-foot,.xy-note')).every(el=>!/[+-]?\\d+(?:\\.\\d+)?e[+-]?\\d+/i.test(el.textContent))`
      ),
      'overview displays decimal deviations without scientific notation'
    )
    await run(`document.querySelector('[data-testid=xy-run]').click()`)
    await delay(150)
    const settingsHandle = await run(
      `(() => {const r=document.querySelector('.xy-resizer.vertical').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+80)}})()`
    )
    window.webContents.sendInputEvent({ type: 'mouseMove', ...settingsHandle })
    window.webContents.sendInputEvent({
      type: 'mouseDown',
      ...settingsHandle,
      button: 'left',
      clickCount: 1
    })
    await delay(50)
    window.webContents.sendInputEvent({
      type: 'mouseMove',
      x: settingsHandle.x - 60,
      y: settingsHandle.y
    })
    await delay(50)
    window.webContents.sendInputEvent({
      type: 'mouseUp',
      x: settingsHandle.x - 60,
      y: settingsHandle.y,
      button: 'left',
      clickCount: 1
    })
    await until(
      () =>
        run(
          `Number(JSON.parse(localStorage.getItem('serialflow.lissajousLayout'))?.settingsWidth)>300`
        ),
      'settings width dragged and saved'
    )
    const overviewHandle = await run(
      `(() => {const r=document.querySelector('.xy-resizer.horizontal').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`
    )
    window.webContents.sendInputEvent({ type: 'mouseMove', ...overviewHandle })
    window.webContents.sendInputEvent({
      type: 'mouseDown',
      ...overviewHandle,
      button: 'left',
      clickCount: 1
    })
    await delay(50)
    window.webContents.sendInputEvent({
      type: 'mouseMove',
      x: overviewHandle.x,
      y: overviewHandle.y - 30
    })
    await delay(50)
    window.webContents.sendInputEvent({
      type: 'mouseUp',
      x: overviewHandle.x,
      y: overviewHandle.y - 30,
      button: 'left',
      clickCount: 1
    })
    await until(
      () =>
        run(
          `Number(JSON.parse(localStorage.getItem('serialflow.lissajousLayout'))?.overviewHeight)>300`
        ),
      'overview height dragged and saved'
    )
    fs.writeFileSync(
      path.join(root, '.tmp/ui-smoke/lissajous.png'),
      (await window.webContents.capturePage()).toPNG()
    )
    window.setSize(1264, 780)
    await delay(150)
    assert(
      await run(
        `(() => {const p=document.querySelector('.xy-panel'); return p.scrollWidth<=p.clientWidth+1 && document.querySelector('.xy-canvas-wrap').clientWidth>250})()`
      ),
      'compact layout fits'
    )
    fs.writeFileSync(
      path.join(root, '.tmp/ui-smoke/lissajous-compact.png'),
      (await window.webContents.capturePage()).toPNG()
    )
    assert.equal(await run(`document.querySelectorAll('.xy-panel [role=alert]').length`), 0)
    await run(
      `document.querySelector('#xy-settings-tab-signal').click(); const el=document.querySelector('[aria-label="XY 数据源"]');el.value='simulation';el.dispatchEvent(new Event('change',{bubbles:true}))`
    )
    window.setSize(1600, 1000)
    await run(`document.querySelector('.xy-body').style.setProperty('--xy-settings-width','560px')`)
    await delay(200)
    assert(
      await run(
        `(() => {const x=document.querySelector('#模拟-ax').getBoundingClientRect();const y=document.querySelector('#模拟-ay').getBoundingClientRect();return Math.abs(x.y-y.y)<2 && y.x>x.x})()`
      ),
      'wide settings arrange X/Y side by side'
    )
    fs.writeFileSync(
      path.join(root, '.tmp/ui-smoke/lissajous-settings.png'),
      (await window.webContents.capturePage()).toPNG()
    )
    await checkLissajousAnalysis(window)
    await run("document.querySelector('#xy-settings-tab-display').click()")
    const points =
      "Array.from(document.querySelectorAll('#xy-settings-display label')).find(label => label.textContent.includes('散点模式')).querySelector('input')"
    await run(`if (!(${points}).checked) (${points}).click()`)
    const restoredView = new Promise<void>((resolve) =>
      window.webContents.once('did-finish-load', () => resolve())
    )
    window.webContents.reload()
    await restoredView
    await until(
      () =>
        run(
          "document.querySelector('#xy-settings-tab-display')?.getAttribute('aria-selected') === 'true'"
        ),
      '恢复显示设置页'
    )
    assert.equal(await run(`(${points}).checked`), true)
    assert.equal(await count(), 0)
    assert.deepEqual(errors, [])
    const report = { ...performanceReport, serialBurstSamples, errors }
    fs.writeFileSync(
      path.join(root, '.tmp/ui-smoke/lissajous-performance.json'),
      JSON.stringify(report, null, 2)
    )
    console.log(JSON.stringify(report))
    clearTimeout(deadline)
    app.exit(0)
  } catch (error) {
    console.error(error)
    const window = BrowserWindow.getAllWindows()[0]
    if (window) {
      console.error(
        await window.webContents
          .executeJavaScript(
            `JSON.stringify({layout:localStorage.getItem('serialflow.lissajousLayout'),width:document.querySelector('.xy-settings')?.clientWidth,visibility:document.visibilityState, running:document.querySelector('[data-testid=xy-run]')?.textContent,frame:document.querySelector('.xy-canvas-wrap canvas')?.dataset,settings:localStorage.getItem('serialflow.lissajous'), overview:document.querySelector('.xy-overview')?.textContent,error:document.querySelector('.xy-panel [role=alert]')?.textContent})`
          )
          .catch(() => 'QA renderer unavailable')
      )
      try {
        fs.writeFileSync(
          path.join(root, '.tmp/ui-smoke/lissajous-failure.png'),
          (await window.webContents.capturePage()).toPNG()
        )
      } catch (captureError) {
        console.error('Failed to capture QA window:', captureError)
      }
    }
    app.exit(1)
  }
})
