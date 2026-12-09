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
  /** 按实际显示顺序读取终端行，排除读屏器的重复播报。 */
  const transcriptRows = (): Promise<string[]> =>
    window.webContents.executeJavaScript(
      `Array.from(document.querySelectorAll('.xterm-accessibility-tree [role=listitem]'), el => el.textContent.replaceAll('\\u00a0', ' ').trimEnd())`
    )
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
  /** 操作终端独立分帧视图，验证与数据收发页面共享业务配置。 */
  const setFramingMode = (mode: string): Promise<unknown> =>
    run(`(() => { const el = document.querySelector('[aria-label="终端分帧方式"]');
      el.value = ${JSON.stringify(mode)}; el.dispatchEvent(new Event('change', {bubbles:true})); })()`)

  assert.deepEqual(
    await run(
      `Array.from(document.querySelectorAll('.workspace-tabs [role=tab]')).map(el => el.textContent)`
    ),
    ['数据收发', '交互式终端', '李萨如曲线']
  )
  // 通过发送栏验证设备命令，两个逗号均参与 XMODEM 校验。
  await run(`document.querySelector('.send-crc-toggle input').click();
    (() => { const select = document.querySelector('.crc-select'); select.value = 'xmodem'; select.dispatchEvent(new Event('change', {bubbles:true}));
    const ending = document.querySelector('.line-ending-select'); ending.value = ''; ending.dispatchEvent(new Event('change', {bubbles:true}));
    const input = document.querySelector('.sender textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'GET(DEV_NAME),,');
    input.dispatchEvent(new Event('input', {bubbles:true})); })()`)
  const commandStart = received().length
  const commandBytes = Buffer.from('GET(DEV_NAME),,BEF8')
  await run('document.querySelector(".send-button").click()')
  await until(() => received().length >= commandStart + commandBytes.length, 'ASCII 追加 BEF8')
  assert.deepEqual(received().subarray(commandStart), commandBytes)
  /** 用真实输入和 Tab 验证候选只修改草稿。 */
  const completeDraft = async (
    selector: string,
    prefix: string,
    expected: string
  ): Promise<void> => {
    const start = received().length
    await run(`document.querySelector(${JSON.stringify(selector)}).select()`)
    await window.webContents.insertText(prefix)
    await until(
      () =>
        run(
          `document.querySelector('.command-suggestions [aria-selected=true] span')?.textContent === ${JSON.stringify(expected)}`
        ),
      '显示最高权重命令'
    )
    key('Tab')
    await until(
      () =>
        run(
          `document.querySelector(${JSON.stringify(selector)}).value === ${JSON.stringify(expected)}`
        ),
      'Tab 补全草稿'
    )
    assert.equal(received().length, start)
  }
  await completeDraft('.sender textarea', 'GE', 'GET(DEV_NAME),,')
  // 同前缀的另一条命令使用两次后应升到第一位，次数通过真实发送入口写入本机历史。
  await run('document.querySelector(".sender textarea").select()')
  await window.webContents.insertText('GET TIME')
  for (const count of [1, 2]) {
    await run('document.querySelector(".send-button").click()')
    await until(
      () =>
        run(
          `JSON.parse(localStorage.getItem('serialflow.commandHistory')).some(row => row.text === 'GET TIME' && row.count === ${count})`
        ),
      '成功发送后更新权重'
    )
  }
  await completeDraft('.sender textarea', 'GE', 'GET TIME')

  // 切换算法并开启换行，确认终端键盘直输不继承这些设置。
  await run(`(() => { const select = document.querySelector('.crc-select'); select.value = 'modbus'; select.dispatchEvent(new Event('change', {bubbles:true})); })();
    (() => { const select = document.querySelector('.line-ending-select'); select.value = ${JSON.stringify('\r\n')}; select.dispatchEvent(new Event('change', {bubbles:true})); })()`)
  await run(`document.querySelector('[aria-label="清空交互记录"]').click();
    (() => { const input = document.querySelector('.sender textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'ubuntu');
    input.dispatchEvent(new Event('input', {bubbles:true})); })()`)
  const logStart = received().length
  const logBytes = new TextEncoder().encode('ubuntu\r\nC7A8')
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
  // 自动发送已确认的内容期间，切换到终端输入下一条命令。
  await run(`document.querySelector('.send-options-trigger').click()`)
  await run(`document.querySelector('.continuous-send').click();
    document.querySelectorAll('.send-stepper input').forEach((input, index) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, index ? '3' : '500');
      input.dispatchEvent(new Event('input', {bubbles:true}));
    });
    document.querySelector('.send-options-trigger').click()`)
  const repeatStart = received().length
  setEcho(false)
  await run('document.querySelector(".send-button").click()')
  await until(() => received().length === repeatStart + logBytes.length, '连续发送第一条完整命令')
  await run('document.querySelector("#workspace-tab-terminal").click()')
  await until(() => run('document.querySelector(".xterm-screen")?.clientHeight > 100'), '终端布局')
  await until(
    () => run('document.activeElement?.getAttribute("aria-label") === "终端命令"'),
    '默认进入整条命令编辑'
  )
  await run('document.querySelector("[aria-label=终端命令]").select()')
  typeText('lis')
  key('Escape')
  await until(
    () => run('document.querySelector("[aria-label=终端命令]")?.value === "lis"'),
    '无设备回显时也能看到输入，Esc 保留草稿'
  )
  await until(
    () => received().length >= repeatStart + 3 * logBytes.length,
    '连续发送只重复已确认命令'
  )
  assert.deepEqual(
    received().subarray(repeatStart),
    Buffer.concat([logBytes, logBytes, logBytes].map((bytes) => Buffer.from(bytes)))
  )
  const draftStart = received().length
  key('l', ['control'])
  typeText('t')
  await until(
    () => run('document.querySelector("[aria-label=终端命令]")?.value === "list"'),
    '继续编辑完整指令'
  )
  assert.equal(received().length, draftStart, '逐字输入期间 TX 不增加')
  key('Return')
  const draftBytes = Buffer.from(appendCrc(Buffer.from('list\r\n'), 'modbus', 'ascii'))
  await until(
    () => received().length >= draftStart + draftBytes.length,
    '按 Enter 一次发送整条指令'
  )
  assert.deepEqual(received().subarray(draftStart), draftBytes)
  const promptText =
    String(await run('document.querySelector("[aria-label=终端端口]").value')) + '>'
  const draftTx = promptText + 'list'
  await until(
    async () => (await transcriptRows()).includes(draftTx),
    '无回显也显示成功发送的整条指令'
  )
  await until(
    () => run('document.querySelector("[aria-label=终端命令]").value === ""'),
    '成功发送后出现空草稿'
  )
  send('Unknown com')
  await until(async () => (await transcriptRows()).includes('Unknown com'), '分段回复立即可见')
  send('mand: list\r')
  send('\nType HELP for available commands.')
  await until(async () => {
    const rows = await transcriptRows()
    const index = rows.indexOf(draftTx)
    return (
      index >= 0 &&
      rows[index + 1] === 'Unknown command: list' &&
      rows[index + 2] === 'Type HELP for available commands.'
    )
  }, '保留输入原文、分包回复和设备换行')
  writeFileSync(
    join(process.cwd(), '.tmp/ui-smoke/serial-terminal-command.png'),
    (await window.capturePage()).toPNG()
  )
  setEcho(true)
  assert.equal(await run('document.querySelector(".serial-terminal-settings").open'), false)
  assert.equal(
    await run(`['终端配色', '终端命令格式', '终端命令 CRC', '终端命令追加', '终端分帧方式'].every(label =>
      document.querySelector('[aria-label="' + label + '"]').closest('.serial-terminal-settings'))`),
    true,
    '配置统一放在设置内'
  )
  await run('document.querySelector(".serial-terminal-settings summary").click()')
  assert.equal(await run('document.querySelector(".serial-terminal-settings").open'), true)
  assert.equal(await run('document.querySelectorAll(".sender").length'), 1, '原发送组件保持唯一')
  assert.equal(
    await run(
      'document.querySelector(".sender").getBoundingClientRect().height === 0 && document.querySelector("[aria-label=终端输入方式]").value === "command"'
    ),
    true
  )
  await run('document.querySelector(".serial-terminal-host").click()')
  await until(
    () => run('document.activeElement?.getAttribute("aria-label") === "终端命令"'),
    '内联命令获得焦点'
  )
  await until(
    () =>
      run(`(() => {
    const input = document.querySelector('[aria-label="终端命令"]').getBoundingClientRect();
    const grid = document.querySelector('.xterm-screen').getBoundingClientRect();
    const prompt = document.querySelector('.terminal-command-prompt span');
    const line = parseFloat(getComputedStyle(prompt).lineHeight);
    const rows = Array.from(document.querySelectorAll('.xterm-accessibility-tree [role=listitem]'));
    const reply = rows.findIndex(el => el.textContent.replaceAll('\\u00a0',' ').trimEnd() === 'Type HELP for available commands.');
    return reply >= 0 && prompt.textContent === ${JSON.stringify(promptText)} && Math.abs(input.left - prompt.getBoundingClientRect().right) < 1 &&
      input.right <= grid.right + 1 && Math.abs(input.top - grid.top - (reply + 2) * line) < 2;
  })()`),
    '回复与下一条输入提示之间留一行空白'
  )
  const terminalSendStart = received().length
  // 模拟编辑时收到设备回复，再验证历史导航可完整恢复未发送的草稿。
  await window.webContents.insertText('!draft')
  send('\nASYNC')
  await until(async () => (await transcriptRows()).includes('ASYNC'), '编辑时收到设备回复')
  const currentDraft = () => run('document.querySelector("[aria-label=终端命令]").value')
  assert.equal(await currentDraft(), '!draft')
  send('\n' + 'output\n'.repeat(120) + 'end')
  await until(async () => (await transcriptRows()).includes('end'), '设备输出滚动到屏幕底部')
  await until(
    () =>
      run(`(() => {
    const box = document.querySelector('.serial-terminal-surface').getBoundingClientRect();
    const editor = document.querySelector('[aria-label=终端命令]').getBoundingClientRect();
    return editor.height > 0 && editor.bottom <= box.bottom + 1 && editor.top > box.top;
  })()`),
    '末行仍可编辑'
  )
  key('Up')
  await until(async () => (await currentDraft()) === 'list', '上一条已发送命令')
  key('Down')
  await until(async () => (await currentDraft()) === '!draft', '恢复未发送的草稿')
  key('l', ['control'])
  await until(async () => !(await transcriptRows()).includes('ASYNC'), '命令行清屏')
  assert.equal(await currentDraft(), '!draft')
  key('c', ['control'])
  await until(async () => (await currentDraft()) === '', '取消当前草稿')
  assert.equal(received().length, terminalSendStart, '历史导航、清屏与取消均留在本地')
  send('READY\r\n\r\n')
  await until(async () => (await transcriptRows()).includes('READY'), '设备输出自带空行')
  await completeDraft('[aria-label="终端命令"]', 'ub', 'ubuntu')
  writeFileSync(
    join(process.cwd(), '.tmp/ui-smoke/serial-terminal-inline.png'),
    (await window.capturePage()).toPNG()
  )
  key('Return')
  await until(
    () => received().length >= terminalSendStart + logBytes.length,
    '终端发送栏 ASCII/CRC/换行'
  )
  assert.deepEqual(received().subarray(terminalSendStart), Buffer.from(logBytes))
  await until(async () => {
    const rows = await transcriptRows()
    const tx = rows.lastIndexOf(promptText + 'ubuntu')
    return (
      tx >= 2 &&
      rows[tx - 2] === 'READY' &&
      rows[tx - 1] === '' &&
      rows[tx + 1] === 'ubuntu' &&
      rows[tx + 2] === 'C7A8'
    )
  }, '快速设备回显按命令和多行回复顺序显示')
  await run(
    "Array.from(document.querySelectorAll('.serial-terminal-settings label')).find(el => el.textContent.includes('显示收发标记')).querySelector('input').click()"
  )
  await run('document.querySelector("[aria-label=终端命令格式]").click()')
  await run(
    `(() => { const ending = document.querySelector('[aria-label="终端命令追加"]'); ending.value = ''; ending.dispatchEvent(new Event('change', {bubbles:true})); })()`
  )
  const hexSendStart = received().length
  const hexBytes = appendCrc(Uint8Array.from([65, 66]), 'modbus')
  await run('document.querySelector("[aria-label=终端命令]").select()')
  await window.webContents.insertText('41')
  // 原生文本域通过字符事件插入换行，模拟完整的 Shift+Enter 按键序列。
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return', modifiers: ['shift'] })
  window.webContents.sendInputEvent({ type: 'char', keyCode: '\r', modifiers: ['shift'] })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return', modifiers: ['shift'] })
  await until(
    () => run('document.querySelector("[aria-label=终端命令]").value === "41\\n"'),
    'Shift+Enter 编辑多行草稿'
  )
  await window.webContents.insertText('42')
  assert.equal(received().length, hexSendStart, '编辑 HEX 草稿期间不发送串口数据')
  key('Return')
  await until(() => received().length >= hexSendStart + hexBytes.length, '终端发送栏 HEX/CRC')
  assert.deepEqual(received().subarray(hexSendStart), Buffer.from(hexBytes))
  await until(
    async () => (await transcriptRows()).includes('T: ' + bytesToHex(hexBytes)),
    'HEX 记录包含实际 CRC 字节'
  )
  await run('document.querySelector("#workspace-tab-interaction").click()')
  assert.equal(await run('document.querySelector(".sender textarea").value'), '')
  assert.equal(await run('document.querySelector(".send-crc-toggle input").checked'), true)
  await run('document.querySelector("#workspace-tab-terminal").click()')
  await until(
    () => run('document.activeElement?.getAttribute("aria-label") === "终端命令"'),
    '返回草稿'
  )
  // 空回车且没有追加字节时，只换一个提示符；后续测试继续使用原来的 CRC。
  await run('document.querySelector(\'[aria-label="终端命令 CRC"]\').click()')
  const beforeBlank = received().length
  await run("document.querySelector('[aria-label=终端命令]').focus()")
  key('Return')
  await until(async () => (await transcriptRows()).includes('>'), '空回车换行')
  assert.equal(received().length, beforeBlank)
  await run('document.querySelector(\'[aria-label="终端命令 CRC"]\').click()')
  await run(`(() => { const mode = document.querySelector('[aria-label="终端输入方式"]');
    mode.value = 'direct'; mode.dispatchEvent(new Event('change', {bubbles:true})); })()`)
  await until(
    () => run('document.activeElement?.classList.contains("xterm-helper-textarea")'),
    '手动选择逐键直输后获得终端焦点'
  )
  await run('document.querySelector("[aria-label=终端命令格式]").click()')
  await run(
    'Array.from(document.querySelectorAll(".serial-terminal-toolbar button")).find(el => el.textContent === "清屏").click()'
  )

  await setFramingMode('fixed')
  await run(`(() => { const el = document.querySelector('[aria-label="终端每帧字节数"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '4'); el.dispatchEvent(new Event('input', {bubbles:true})); })()`)
  send('FR')
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert(!String(await screen()).includes('FR'), '终端必须等待完整帧')
  send('AM')
  await until(async () => String(await screen()).includes('FRAM'), '共用固定长度分帧')
  await setFramingMode('idle')
  await run(`(() => { const el = document.querySelector('[aria-label="终端空闲时间"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '20'); el.dispatchEvent(new Event('input', {bubbles:true})); })()`)
  send('IDLE')
  await until(async () => String(await screen()).includes('IDLE'), '空闲超时分帧')
  assert.equal(
    await run('document.querySelector("#receive-framing-settings .framing-mode select").value'),
    'idle'
  )
  assert.equal(
    await run('document.querySelector("#receive-framing-settings .framing-parameter input").value'),
    '20'
  )
  await setFramingMode('raw')
  await run('document.querySelector(".serial-terminal-settings summary").click()')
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
  await run('document.querySelector(".xterm-helper-textarea").focus()')
  const completionStart = received().length
  typeText('ub')
  await until(
    () =>
      run(
        'document.querySelector(".command-suggestions [aria-selected=true] span")?.textContent === "ubuntu"'
      ),
    '逐键输入回显后提示'
  )
  key('Tab')
  await until(() => received().subarray(completionStart).toString() === 'ubuntu', '仅追加候选后缀')
  key('Return')
  await until(
    () => received().subarray(completionStart).toString() === 'ubuntu\r',
    '接受候选后单独回车'
  )
  send('\r\nlogin: ')
  const start = received().length
  typeText('root')
  key('Return')
  key('Up')
  key('c', ['control'])
  const expected = Buffer.from('root\r\x1b[A\x03')
  await until(() => received().length >= start + expected.length, '按键发送')
  assert.deepEqual(received().subarray(start), expected, '输入必须按序原样发送，不带 CRC 或额外 LF')
  await until(async () => String(await screen()).includes('root'), '设备回显')
  // 只统计屏幕行，读屏器的实时播报区域会再次包含刚输出的字符。
  const visibleRows = await run('document.querySelector(".xterm-accessibility-tree").textContent')
  assert.equal(String(visibleRows).split('root').length - 1, 1, '不得叠加本地回显')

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
  await setFramingMode('idle')
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  writeFileSync(
    join(process.cwd(), '.tmp/ui-smoke/serial-terminal.png'),
    (await window.capturePage()).toPNG()
  )
  await run('document.querySelector(".serial-terminal-settings summary").click()')
  assert.equal(await run('document.querySelector(".serial-terminal-settings").open'), true)
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  writeFileSync(
    join(process.cwd(), '.tmp/ui-smoke/serial-terminal-settings.png'),
    (await window.capturePage()).toPNG()
  )
  await run('document.querySelector(".serial-terminal-settings summary").focus()')
  key('Escape')
  await until(
    () => run('!document.querySelector(".serial-terminal-settings").open'),
    'Esc 关闭设置'
  )
  await setFramingMode('raw')
  await run('document.querySelector(".xterm-helper-textarea").focus()')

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
