/**
 * #186：设备工作台人工操作录制与 WebdriverIO / Appium 脚本生成。
 */

export type RecordedAppAction = 'tap' | 'swipe' | 'text' | 'key' | 'rotate'

export interface RecordedAppStep {
  id: string
  action: RecordedAppAction
  label: string
  payload: Record<string, unknown>
  frameSize: { width: number; height: number } | null
  recordedAt: string
}

const KEY_CODE_MAP: Record<string, { code: number; name: string }> = {
  back: { code: 4, name: 'KEYCODE_BACK' },
  home: { code: 3, name: 'KEYCODE_HOME' },
  recents: { code: 187, name: 'KEYCODE_APP_SWITCH' },
  enter: { code: 66, name: 'KEYCODE_ENTER' },
  delete: { code: 67, name: 'KEYCODE_DEL' },
  volume_up: { code: 24, name: 'KEYCODE_VOLUME_UP' },
  volume_down: { code: 25, name: 'KEYCODE_VOLUME_DOWN' },
  power: { code: 26, name: 'KEYCODE_POWER' },
}

let stepSeq = 0

/** 根据一次成功下发的设备输入构造录制步骤对象；不支持的 action 返回 null。 */
export function createRecordedStep(
  payload: Record<string, unknown>,
  label: string,
  frameSize: { width: number; height: number } | null,
): RecordedAppStep | null {
  const action = payload.action
  if (action !== 'tap' && action !== 'swipe' && action !== 'text' && action !== 'key' && action !== 'rotate') {
    return null
  }
  stepSeq += 1
  return {
    id: `rec-${Date.now()}-${stepSeq}`,
    action,
    label,
    payload: { ...payload },
    frameSize: frameSize ? { width: frameSize.width, height: frameSize.height } : null,
    recordedAt: new Date().toISOString(),
  }
}

function renderStepCode(step: RecordedAppStep, index: number): string[] {
  const comment = `  // ${index + 1}. ${step.label}`
  const p = step.payload

  if (step.action === 'tap') {
    const x = Number(p.x ?? 0)
    const y = Number(p.y ?? 0)
    return [
      comment,
      `  await driver.action('pointer', { parameters: { pointerType: 'touch' } })`,
      `    .move({ x: ${x}, y: ${y} })`,
      `    .down()`,
      `    .up()`,
      `    .perform()`,
    ]
  }

  if (step.action === 'swipe') {
    const x1 = Number(p.x1 ?? 0)
    const y1 = Number(p.y1 ?? 0)
    const x2 = Number(p.x2 ?? 0)
    const y2 = Number(p.y2 ?? 0)
    const duration = Number(p.durationMs ?? 300)
    return [
      comment,
      `  await driver.action('pointer', { parameters: { pointerType: 'touch' } })`,
      `    .move({ x: ${x1}, y: ${y1} })`,
      `    .down()`,
      `    .move({ x: ${x2}, y: ${y2}, duration: ${duration} })`,
      `    .up()`,
      `    .perform()`,
    ]
  }

  if (step.action === 'text') {
    const text = String(p.text ?? '')
    return [
      comment,
      `  await driver.execute('mobile: shell', { command: 'input', args: ['text', ${JSON.stringify(text)}] })`,
    ]
  }

  if (step.action === 'key') {
    const key = String(p.key ?? '')
    const mapped = KEY_CODE_MAP[key]
    if (mapped) {
      return [
        comment,
        `  await driver.pressKeyCode(${mapped.code}) // ${mapped.name}`,
      ]
    }
    return [
      comment,
      `  await driver.execute('mobile: shell', { command: 'input', args: ['keyevent', ${JSON.stringify(key)}] })`,
    ]
  }

  // rotate
  return [
    comment,
    `  {`,
    `    const orientation = await driver.getOrientation()`,
    `    await driver.setOrientation(orientation === 'LANDSCAPE' ? 'PORTRAIT' : 'LANDSCAPE')`,
    `  }`,
  ]
}

/** 将工作台录制的步骤序列生成标准 Appium / WebdriverIO（TS/JS）脚本。 */
export function buildRecordedAppScriptSource(
  steps: RecordedAppStep[],
  meta: { serial?: string | null; deviceName?: string | null },
): string {
  const firstFrame = steps.find((step) => step.frameSize !== null)?.frameSize ?? null
  const header = [
    '/**',
    ' * 由 TestPilot 设备工作台录制生成',
    meta.deviceName ? ` * 目标设备：${meta.deviceName}` : null,
    meta.serial ? ` * 设备序列号：${meta.serial}` : null,
    firstFrame ? ` * 录制分辨率：${firstFrame.width} × ${firstFrame.height}` : null,
    ` * 录制步骤数：${steps.length}`,
    ' */',
    'export async function runRecordedScenario(driver: WebdriverIO.Browser): Promise<void> {',
  ].filter((line): line is string => line !== null)

  const body = steps.flatMap((step, index) => {
    const lines = renderStepCode(step, index)
    return index < steps.length - 1 ? [...lines, ''] : lines
  })

  return [...header, ...body, '}'].join('\n')
}
