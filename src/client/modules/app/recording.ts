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
  const stepTitle = JSON.stringify(`${index + 1}. ${step.label}`)
  const p = step.payload

  if (step.action === 'tap') {
    const x = Number(p.x ?? 0)
    const y = Number(p.y ?? 0)
    return [
      `  await step(${stepTitle}, async () => {`,
      `    // 建议回放前结合实时控件树替换为 ~accessibilityId 或 id= 语义定位器`,
      `    await driver.execute('mobile: clickGesture', { x: ${x}, y: ${y} })`,
      `  })`,
    ]
  }

  if (step.action === 'swipe') {
    const x1 = Number(p.x1 ?? 0)
    const y1 = Number(p.y1 ?? 0)
    const x2 = Number(p.x2 ?? 0)
    const y2 = Number(p.y2 ?? 0)
    const duration = Math.max(100, Number(p.durationMs ?? 300))
    const left = Math.min(x1, x2)
    const top = Math.min(y1, y2)
    const width = Math.max(10, Math.abs(x2 - x1))
    const height = Math.max(10, Math.abs(y2 - y1))
    const direction = Math.abs(y2 - y1) >= Math.abs(x2 - x1) ? (y2 < y1 ? 'up' : 'down') : x2 < x1 ? 'left' : 'right'
    return [
      `  await step(${stepTitle}, async () => {`,
      `    await driver.execute('mobile: swipeGesture', { left: ${left}, top: ${top}, width: ${width}, height: ${height}, direction: '${direction}', percent: 0.75, speed: ${Math.round((Math.max(width, height) * 1000) / duration)} })`,
      `  })`,
    ]
  }

  if (step.action === 'text') {
    const text = String(p.text ?? '')
    return [
      `  await step(${stepTitle}, async () => {`,
      `    // 建议替换为 driver.setValue('<selector>', ...) 避免依赖 adb_shell`,
      `    await driver.execute('mobile: shell', { command: 'input', args: ['text', ${JSON.stringify(text)}] })`,
      `  })`,
    ]
  }

  if (step.action === 'key') {
    const key = String(p.key ?? '')
    if (key === 'back') {
      return [
        `  await step(${stepTitle}, async () => {`,
        `    await driver.back()`,
        `  })`,
      ]
    }
    const mapped = KEY_CODE_MAP[key]
    if (mapped) {
      return [
        `  await step(${stepTitle}, async () => {`,
        `    await driver.execute('mobile: pressKey', { keycode: ${mapped.code} }) // ${mapped.name}`,
        `  })`,
      ]
    }
    return [
      `  await step(${stepTitle}, async () => {`,
      `    await driver.execute('mobile: shell', { command: 'input', args: ['keyevent', ${JSON.stringify(key)}] })`,
      `  })`,
    ]
  }

  // rotate
  return [
    `  await step(${stepTitle}, async () => {`,
    `    // 当前纯 JS runner 未封装屏幕旋转 API，需按目标机型调整或通过 Appium 扩展调用`,
    `    await driver.pause(200)`,
    `  })`,
  ]
}

/** 将工作台录制的步骤序列生成可直接被 TestPilot 沙箱执行器回放的脚本。 */
export function buildRecordedAppScriptSource(
  steps: RecordedAppStep[],
  meta: { serial?: string | null; deviceName?: string | null },
): string {
  const firstFrame = steps.find((step) => step.frameSize !== null)?.frameSize ?? null
  const header = [
    '/**',
    ' * 由 TestPilot 设备工作台录制生成（可直接回放）',
    meta.deviceName ? ` * 目标设备：${meta.deviceName}` : null,
    meta.serial ? ` * 设备序列号：${meta.serial}` : null,
    firstFrame ? ` * 录制分辨率：${firstFrame.width} × ${firstFrame.height}` : null,
    ` * 录制步骤数：${steps.length}`,
    ' */',
    'export default async function ({ driver, step }) {',
  ].filter((line): line is string => line !== null)

  const body = steps.flatMap((step, index) => {
    const lines = renderStepCode(step, index)
    return index < steps.length - 1 ? [...lines, ''] : lines
  })

  return [...header, ...body, '}'].join('\n')
}
