import assert from 'node:assert/strict'
import type { BrowserWindow, KeyboardInputEvent } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appendCrc, bytesToHex } from '../src/renderer/src/serial-utils'

/** 使用真实 Electron 终端和 TCP 回环验证键盘字节、回显、ANSI 与 TAB 切换。 */
export async function checkSerialTerminal(
  window: BrowserWindow,
  send: (text: string) => void,
  received: () => Buffer,
  setEcho: (enabled: boolean) => void
): Promise<void> {
  const run = (source: string): Promise<unknown> => window.webContents.executeJavaScript(source)
  /** 等待界面或回环通讯完成，超时给出当前断言。 */
  const until = async (check: () => unknown | Promise<unknown>, label: string): Promise<void> => {
    const deadline = Date.now() + 8000
    while (!(await check())) {
      if (Date.now() > deadline) {
        console.error({
          label,
          tail: received().subarray(-32).toString('hex'),
          focused: await run('document.activeElement?.outerHTML'),
          screen: await screen()
        })
        writeFileSync(
          join(process.cwd(), '.tmp/ui-smoke/serial-terminal-failure.png'),
          (await window.capturePage()).toPNG()
        )
        throw new Error(`终端验证超时：${label}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
  }
  /** 读取无障碍文本，覆盖终端实际解析后的屏幕内容。 */
  const screen = (): Promise<unknown> =>
    run('document.querySelector(".xterm-accessibility")?.textContent || ""')
  /** 向已聚焦的终端发送真实键盘事件。 */
  const key = (keyCode: string, modifiers: KeyboardInputEvent['modifiers'] = []): void => {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }
  /** 用字符按键事件输入，避免 insertText 绕过终端的键盘处理。 */
  const typeText = (text: string): void => {
    for (const character of text) {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: character })
      window.webContents.sendInputEvent({ type: 'char', keyCode: character })
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: character })
    }
  }

  assert.deepEqual(
    await run(
      `Array.from(document.querySelectorAll('.workspace-tabs [role=tab]')).map(el => el.textContent)`
    ),
    ['数据收发', '交互式终端', '李萨如曲线']
  )
  // 故意开启普通发送区的 CRC 和换行，确认终端路径不继承这些设置。
  await run(`document.querySelector('.send-crc-toggle input').click();
    (() => { const select = document.querySelector('.line-ending-select'); select.value = ${JSON.stringify('\r\n')}; select.dispatchEvent(new Event('change', {bubbles:true})); })()`)
  await run(`document.querySelector('[aria-label="清空交互记录"]').click();
    (() => { const input = document.querySelector('.sender textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'ubuntu');
    input.dispatchEvent(new Event('input', {bubbles:true})); })()`)
  const logStart = received().length
  const logBytes = appendCrc(new TextEncoder().encode('ubuntu\r\n'), 'modbus')
  await run('document.querySelector(".send-button").click()')
  await until(() => received().length >= logStart + logBytes.length, '普通发送 CRC')
  assert.deepEqual(received().subarray(logStart), Buffer.from(logBytes))
  await until(
    () =>
      run('document.querySelector(".interaction-entry.tx pre")?.textContent.includes("ubuntu")'),
    'TX 文本显示'
  )
  await run('document.querySelector(".receive-format-toggle").click()')
  await until(
    () =>
      run(
        `document.querySelector('.interaction-entry.tx pre')?.textContent === ${JSON.stringify(bytesToHex(logBytes))}`
      ),
    'TX 完整 HEX'
  )
  await run('document.querySelector(".receive-format-toggle").click()')
  await until(
    () =>
      run('document.querySelector(".interaction-entry.tx pre")?.textContent.includes("ubuntu")'),
    '历史 TX 切回文本'
  )
  await run('document.querySelector("#workspace-tab-terminal").click()')
  await until(() => run('document.querySelector(".xterm-screen")?.clientHeight > 100'), '终端布局')
  assert.equal(
    await run(`(() => { const el = document.querySelector('.terminal.xterm');
    const style = getComputedStyle(el); const screen = el.querySelector('.xterm-screen');
    return style.padding === '0px' && style.overflow === 'hidden' && screen.clientWidth <= el.clientWidth + 1; })()`),
    true,
    '终端外层不能产生额外滚动条'
  )
  send('\x1b[2J\x1b[H\x1b[32mlogin:\x1b[0m ')
  await until(async () => String(await screen()).includes('login:'), 'ANSI 登录提示')
  assert(!String(await screen()).includes('[32m'), 'ANSI 序列不应作为普通文本显示')
  const start = received().length
  await run('document.querySelector(".xterm-helper-textarea").focus()')
  typeText('root')
  key('Return')
  key('Up')
  key('c', ['control'])
  const expected = Buffer.from('root\r\x1b[A\x03')
  await until(() => received().length >= start + expected.length, '按键发送')
  assert.deepEqual(received().subarray(start), expected, '输入必须按序原样发送，不带 CRC 或额外 LF')
  await until(async () => String(await screen()).includes('root'), '设备回显')
  assert.equal(String(await screen()).split('root').length - 1, 1, '不得叠加本地回显')

  setEcho(false)
  const passwordStart = received().length
  typeText('secret')
  await until(() => received().length >= passwordStart + 6, '密码直发')
  assert(!String(await screen()).includes('secret'), '设备不回显时，本地不得显示密码')
  const pasteBytes = Buffer.from('echo 中文\r')
  await run(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify('echo 中文\n')});
    document.querySelector('.xterm').dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true})); })()`)
  await until(() => received().length >= passwordStart + 6 + pasteBytes.length, 'UTF-8 粘贴')
  assert.deepEqual(received().subarray(passwordStart + 6), pasteBytes)
  await run('document.querySelector("#workspace-tab-interaction").click()')
  send('\r\nBACKGROUND\r\n')
  await until(async () => String(await screen()).includes('BACKGROUND'), '后台接收')
  await run('document.querySelector("#workspace-tab-terminal").click()')
  assert(String(await screen()).includes('login:'), '切换 TAB 必须保留屏幕')
  window.webContents.send('serial:data', {
    path: 'OTHER-PORT',
    chunks: [Buffer.from('WRONG_PORT')]
  })
  send('RIGHT_PORT')
  await until(async () => String(await screen()).includes('RIGHT_PORT'), '端口过滤')
  assert(!String(await screen()).includes('WRONG_PORT'))
  writeFileSync(
    join(process.cwd(), '.tmp/ui-smoke/serial-terminal.png'),
    (await window.capturePage()).toPNG()
  )

  // 使用隔离窗口中的剪贴板替身，验证快捷键和右键粘贴而不覆盖用户剪贴板。
  await run(`window.__terminalCopies = []; Object.defineProperty(navigator.clipboard, 'writeText', {configurable:true, value:async text => { window.__terminalCopies.push(text) }});
    Object.defineProperty(navigator.clipboard, 'readText', {configurable:true, value:async () => 'PASTE'});`)
  let operationStart = received().length
  key('Backspace')
  await until(() => received().length === operationStart + 1, '默认退格')
  assert.equal(received()[operationStart], 0x7f)
  await run(`document.querySelector('.serial-terminal-settings summary').click();
    (() => { const select = document.querySelector('[aria-label="终端退格"]'); select.value = ${JSON.stringify('\x08')}; select.dispatchEvent(new Event('change', {bubbles:true}));
    const enter = document.querySelector('[aria-label="终端回车"]'); enter.value = ${JSON.stringify('\r\n')}; enter.dispatchEvent(new Event('change', {bubbles:true})); })()`)
  await run(
    'document.querySelector(".serial-terminal-settings summary").click(); document.querySelector(".xterm-helper-textarea").focus()'
  )
  operationStart = received().length
  key('Backspace')
  key('Return')
  await until(() => received().length === operationStart + 3, '自定义退格回车')
  assert.deepEqual(received().subarray(operationStart), Buffer.from([8, 13, 10]))

  operationStart = received().length
  key('v', ['control', 'shift'])
  await until(() => received().length === operationStart + 5, '快捷键粘贴')
  await run(
    `document.querySelector('.serial-terminal-host').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true}))`
  )
  await until(() => received().length === operationStart + 10, '右键粘贴')
  assert.equal(received().subarray(operationStart).toString(), 'PASTEPASTE')
  const finalBytes = received().length
  await run(
    `document.querySelector('.serial-terminal-host').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, ctrlKey:true}));`
  )
  await until(() => run('Boolean(document.querySelector(".serial-terminal-menu"))'), '终端右键菜单')
  await run(
    'Array.from(document.querySelectorAll(".serial-terminal-menu button")).find(el => el.textContent === "全选").click()'
  )
  await until(
    () => run('window.__terminalCopies.some(text => text.includes("login:"))'),
    '选中自动复制'
  )
  const copyCount = Number(await run('window.__terminalCopies.length'))
  await run('document.querySelector(".xterm-helper-textarea").focus()')
  key('c', ['control', 'shift'])
  await until(() => run(`window.__terminalCopies.length > ${copyCount}`), '快捷键复制')

  await run(
    'Array.from(document.querySelectorAll(".serial-terminal-toolbar button")).find(el => el.textContent === "清屏").click()'
  )
  await until(async () => !String(await screen()).includes('login:'), '清屏')
  assert.equal(received().length, finalBytes, '清屏和切换 TAB 不向设备发送数据')
  setEcho(true)
  await run('document.querySelector("#workspace-tab-interaction").click()')
  await run('document.querySelector(".send-crc-toggle input").click()')
  const saved = JSON.parse(String(await run('localStorage.getItem("serialflow.terminalSettings")')))
  assert.equal(saved.theme, 'dark')
  assert.equal(saved.enter, '\r\n')
  assert.equal(saved.backspace, '\x08')
  console.log(
    'PASS: 终端 TAB、ANSI、按键、CRC 隔离、密码回显、后台接收、端口过滤、清屏、复制粘贴、回车退格与设置保存'
  )
}
