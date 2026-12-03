import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow, DownloadItem } from 'electron'
import { defaultSettings } from '../src/renderer/src/lissajous/model'
import { parseSession, sessionText } from '../src/renderer/src/lissajous/session'
import type { Session } from '../src/renderer/src/lissajous/analysis'

export async function checkLissajousAnalysis(window: BrowserWindow): Promise<void> {
  const run = (source: string): Promise<unknown> => window.webContents.executeJavaScript(source)
  const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
  const until = async (source: string, description: string): Promise<void> => {
    const end = Date.now() + 12000
    while (Date.now() < end) {
      if (await run(source)) return
      await delay(40)
    }
    throw new Error('XY analysis timed out: ' + description)
  }
  const click = async (selector: string): Promise<void> => {
    await run(`document.querySelector(${JSON.stringify(selector)}).click()`)
    await delay(50)
  }
  const input = async (label: string, value: number): Promise<void> => {
    await run(`(() => {const label=Array.from(document.querySelectorAll('#xy-settings-tools label')).find(el=>el.textContent.trim()===${JSON.stringify(label)});const el=label.querySelector('input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(String(value))});el.dispatchEvent(new Event('input',{bubbles:true}));})()`)
    await delay(50)
  }
  const output = join(process.cwd(), '.tmp/ui-smoke')
  await run(
    `localStorage.setItem('serialflow.lissajous',JSON.stringify(${JSON.stringify({ ...defaultSettings, windowSeconds: 0, capacity: 100000, sampleRate: 2000 })}))`
  )
  const loaded = new Promise<void>((resolve) =>
    window.webContents.once('did-finish-load', () => resolve())
  )
  window.webContents.reload()
  await loaded
  await until('Boolean(document.querySelector("#workspace-tab-xy"))', 'workspace reloaded')
  await click('#workspace-tab-xy')
  await until(
    'Boolean(document.querySelector("[data-testid=xy-run]:not(:disabled)"))',
    'analysis worker ready'
  )
  await delay(250)
  await click('[data-testid=xy-run]')
  await until(
    `Number(document.querySelector('[data-metric="有效采样点"]').textContent.replaceAll(',',''))>=4000`,
    'circle samples'
  )
  await click('[data-testid=xy-trend-toggle]')
  await until('document.querySelector(".xy-trend")?.width>0', 'real error trend canvas')
  await click('[data-testid=xy-analysis-toggle]')
  await click('[data-testid=xy-tool-record]')
  await input('录制点数上限', 5000)
  await click('[data-testid=xy-record]')
  await click('[data-testid=xy-tool-fit]')
  await click('[data-testid=xy-fit-circle]')
  await until(
    `Array.from(document.querySelector('[data-testid=xy-fit-result]').querySelectorAll('tr')).some(row=>row.children[0].textContent==='半径'&&row.children[1].textContent==='1.0000')`,
    'background circle fit'
  )
  await click('[data-testid=xy-freeze]')
  await click('[data-testid=xy-cursors-toggle]')
  const positions = (await run(
    `(() => {const r=document.querySelector('.xy-canvas-wrap').getBoundingClientRect();return {x:r.x+(58+r.width-24)/2,y:r.y+24+(r.height-68)/2}})()`
  )) as { x: number; y: number }
  for (const delta of [60, -60]) {
    const position = { x: Math.round(positions.x + delta), y: Math.round(positions.y) }
    window.webContents.sendInputEvent({ type: 'mouseMove', ...position })
    window.webContents.sendInputEvent({
      type: 'mouseDown',
      ...position,
      button: 'left',
      clickCount: 1
    })
    await delay(40)
    window.webContents.sendInputEvent({
      type: 'mouseUp',
      ...position,
      button: 'left',
      clickCount: 1
    })
    await delay(100)
  }
  await until(
    `Array.from(document.querySelector('[data-testid=xy-cursor-results]').querySelectorAll('tbody tr')).every(row=>row.children[1].textContent!=='—')`,
    'original A/B samples selected'
  )
  assert(
    await run(
      `(() => {const rows=document.querySelector('[data-testid=xy-cursor-results]').querySelectorAll('tbody tr');return Number(rows[0].children[1].textContent)>0.9 && Number(rows[1].children[1].textContent)<-0.9})()`
    )
  )
  await click('[data-testid=xy-freeze]')
  await click('[data-testid=xy-tool-record]')
  await until(
    `document.querySelector('[data-testid=xy-record-status]').textContent.includes('5,000') && document.querySelector('[data-testid=xy-record]').textContent==='开始录制'`,
    'bounded recording completes'
  )
  const downloads: string[] = []
  let downloadIndex = 0
  const onDownload = (_event: unknown, item: DownloadItem): void => {
    const extension = item.getFilename().split('.').at(-1)
    const path = join(output, 'xy-analysis-export-' + ++downloadIndex + '.' + extension)
    item.setSavePath(path)
    item.once('done', (_event, state) => {
      if (state === 'completed') downloads.push(path)
    })
  }
  window.webContents.session.on('will-download', onDownload)
  const waitDownload = async (count: number): Promise<void> => {
    const end = Date.now() + 12000
    while (downloads.length < count) {
      if (Date.now() > end) throw new Error('XY export did not finish')
      await delay(40)
    }
  }
  const importFile = async (path: string): Promise<void> => {
    if (!window.webContents.debugger.isAttached()) window.webContents.debugger.attach('1.3')
    const doc = await window.webContents.debugger.sendCommand('DOM.getDocument')
    const node = await window.webContents.debugger.sendCommand('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: '[data-testid=xy-import]'
    })
    await window.webContents.debugger.sendCommand('DOM.setFileInputFiles', {
      nodeId: node.nodeId,
      files: [path]
    })
    window.webContents.debugger.detach()
  }
  try {
    await click('[data-testid=xy-export-json]')
    await waitDownload(1)
    await click('[data-testid=xy-export-csv]')
    await waitDownload(2)
    for (const path of downloads)
      assert.equal(parseSession(readFileSync(path, 'utf8'), path).data.length / 5, 5000)
    const invalidFile = join(output, 'xy-analysis-invalid.csv')
    writeFileSync(invalidFile, 'time,x,y\n1,not-a-number,2')
    await importFile(invalidFile)
    await until(
      `document.querySelector('#xy-settings-tools .xy-warning')?.textContent.includes('有限数值')`,
      'invalid import reports a recoverable error'
    )
    assert(await run(`!document.querySelector('[data-testid=xy-run]').disabled`))
    await importFile(downloads[1])
    await until(
      `document.querySelector('[data-testid=xy-replay]')?.textContent.includes('5,000')`,
      'CSV file imported after invalid input'
    )
    await importFile(downloads[0])
    await until(
      `document.querySelector('[data-testid=xy-replay]')?.textContent.includes('.json')`,
      'JSON file imported'
    )
    await run(
      `(() => {const el=document.querySelector('[data-testid=xy-replay-seek]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'100');el.dispatchEvent(new Event('input',{bubbles:true}));})()`
    )
    await until(
      `document.querySelector('[data-testid=xy-replay-seek]').value==='100'`,
      'replay seek'
    )
    await click('[data-testid=xy-replay-next]')
    await until(
      `document.querySelector('[data-testid=xy-replay-seek]').value==='101'`,
      'single step'
    )
    await run(
      `(() => {const el=document.querySelector('[aria-label="回放速度"]');el.value='2';el.dispatchEvent(new Event('change',{bubbles:true}))})()`
    )
    await click('[data-testid=xy-replay-play]')
    await until(
      `Number(document.querySelector('[data-testid=xy-replay-seek]').value)>200`,
      'speed playback advances'
    )
    await click('[data-testid=xy-replay-play]')
    await delay(100)
    const paused = await run(`document.querySelector('[data-testid=xy-replay-seek]').value`)
    await delay(150)
    assert.equal(await run(`document.querySelector('[data-testid=xy-replay-seek]').value`), paused)

    const count = 100000,
      data = new Float64Array(count * 5),
      angle = (32 * Math.PI) / 180
    for (let i = 0; i < count; i++) {
      const t = (i / count) * Math.PI * 4,
        u = 1.5 * Math.cos(t),
        v = 0.6 * Math.sin(t)
      const x = 0.2 + Math.cos(angle) * u - Math.sin(angle) * v,
        y = -0.1 + Math.sin(angle) * u + Math.cos(angle) * v
      data.set([x, y, i / 50000, Number(i === 0), Math.abs(Math.hypot(x, y) - 1)], i * 5)
    }
    const session: Session = {
      version: 1,
      name: 'Ellipse QA',
      createdAt: new Date().toISOString(),
      settings: { ...defaultSettings, windowSeconds: 0 },
      data
    }
    const ellipseFile = join(output, 'xy-analysis-ellipse.json')
    writeFileSync(ellipseFile, sessionText(session, 'json'))
    await importFile(ellipseFile)
    await until(
      `document.querySelector('[data-testid=xy-replay]').textContent.includes('100,000')`,
      '100k raw ellipse imported'
    )
    await click('[data-testid=xy-tool-fit]')
    await click('[data-testid=xy-fit-ellipse]')
    await until(
      `document.querySelector('[data-testid=xy-fit-result]').textContent.includes('32.0000')`,
      'rotated ellipse fit'
    )
    assert(
      await run(
        `document.querySelector('[data-testid=xy-fit-result]').textContent.includes('1.5000') && document.querySelector('[data-testid=xy-fit-result]').textContent.includes('0.6000')`
      )
    )
    await delay(150) // Wait for the fitted overlay to reach the worker canvas.
    writeFileSync(
      join(output, 'lissajous-analysis.png'),
      (await window.webContents.capturePage()).toPNG()
    )

    await click('[data-testid=xy-replay-live]')
    await click('[data-testid=xy-tool-capture]')
    await input('触发前 / s', 0.2)
    await input('触发后 / s', 0.2)
    await input('抓取点数上限', 2000)
    await click('[data-testid=xy-trigger-arm]')
    await delay(350)
    await click('#xy-settings-tab-signal')
    await click('[data-preset="模拟-ellipse"]')
    await click('#xy-settings-tab-tools')
    await until(
      `document.querySelector('[data-testid=xy-capture-status]').textContent.includes('抓取完成')`,
      'sustained exceedance captured'
    )
    await until(
      `!document.querySelector('[data-testid=xy-capture-png]').disabled`,
      'capture PNG generated'
    )
    await click('[data-testid=xy-capture-png]')
    await waitDownload(3)
    assert.equal(readFileSync(downloads[2]).subarray(1, 4).toString(), 'PNG')
    await run(
      `Array.from(document.querySelectorAll('#xy-settings-tools button')).find(el=>el.textContent==='导出抓取 JSON').click()`
    )
    await waitDownload(4)
    const captured = parseSession(readFileSync(downloads[3], 'utf8'), 'capture')
    assert(captured.data.length / 5 > 100 && captured.data.length / 5 <= 2000)
    assert(captured.trigger && captured.trigger.threshold === 0.05)
    await click('[data-testid=xy-load-capture]')
    await until(
      `document.querySelector('[data-testid=xy-replay]').textContent.includes('超差抓取')`,
      'captured data replay'
    )
    assert(downloads.every(existsSync))
    writeFileSync(
      join(output, 'lissajous-trigger.png'),
      (await window.webContents.capturePage()).toPNG()
    )
    console.log(
      'XY analysis: original-point A/B cursors, 100k ellipse fitting, peak trend, sustained capture PNG/JSON, recording JSON/CSV, seek/step/speed replay passed'
    )
  } finally {
    window.webContents.session.removeListener('will-download', onDownload)
  }
}
