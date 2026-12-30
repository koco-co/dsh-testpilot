/**
 * APP 模拟器辅助面板：adb 端口转发（reverse / forward）管理。
 */
import type React from 'react'
import type { ClientKit } from '../../kit.js'
import { toErrorMessage } from '../../../shared/utils.js'
import type { AndroidSessionView } from './types.js'

export interface PortForwardingPanelProps {
  sessionItems: AndroidSessionView[]
}

export function createPortForwardingPanel(kit: ClientKit) {
  const { h, useState, call, Select, TableFrame } = kit

  function PortForwardingPanel({ sessionItems }: PortForwardingPanelProps): JSX.Element {
    const [portSerial, setPortSerial] = useState('')
    const [portDirection, setPortDirection] = useState<'reverse' | 'forward'>('reverse')
    const [portLocal, setPortLocal] = useState('7801')
    const [portRemote, setPortRemote] = useState('7801')
    const [portBusy, setPortBusy] = useState(false)
    const [portMsg, setPortMsg] = useState<string | null>(null)
    const [portRules, setPortRules] = useState<{
      reverse: Array<{ serial: string; local: string; remote: string }>
      forward: Array<{ serial: string; local: string; remote: string }>
    }>({ reverse: [], forward: [] })

    const refreshPorts = async (serialOverride?: string): Promise<void> => {
      const targetSerial = (serialOverride ?? portSerial).trim()
      setPortBusy(true)
      try {
        const res = (await call(
          `/tp/api/android/ports${targetSerial ? `?serial=${encodeURIComponent(targetSerial)}` : ''}`,
        )) as {
          reverse?: Array<{ serial: string; local: string; remote: string }>
          forward?: Array<{ serial: string; local: string; remote: string }>
        }
        setPortRules({ reverse: res.reverse ?? [], forward: res.forward ?? [] })
      } catch (err) {
        setPortMsg(toErrorMessage(err))
      } finally {
        setPortBusy(false)
      }
    }

    const addPortRule = async (): Promise<void> => {
      const targetSerial = portSerial.trim() || sessionItems.find((s) => s.serial)?.serial || ''
      if (!targetSerial) {
        setPortMsg('请先填写在线设备或模拟器序列号（如 emulator-5554）')
        return
      }
      setPortBusy(true)
      setPortMsg(null)
      try {
        await call('/tp/api/android/ports', {
          method: 'POST',
          body: JSON.stringify({
            serial: targetSerial,
            direction: portDirection,
            localPort: Number(portLocal),
            remotePort: Number(portRemote),
          }),
        })
        setPortSerial(targetSerial)
        setPortMsg(`已添加 ${portDirection} 转发（宿主机 ${portLocal} ↔ 设备 ${portRemote}）`)
        await refreshPorts(targetSerial)
      } catch (err) {
        setPortMsg(toErrorMessage(err))
      } finally {
        setPortBusy(false)
      }
    }

    const removePortRule = async (direction: 'reverse' | 'forward', serial: string, spec: string): Promise<void> => {
      setPortBusy(true)
      setPortMsg(null)
      try {
        await call('/tp/api/android/ports', {
          method: 'DELETE',
          body: JSON.stringify({ serial, direction, spec }),
        })
        await refreshPorts(serial)
      } catch (err) {
        setPortMsg(toErrorMessage(err))
      } finally {
        setPortBusy(false)
      }
    }

    return h(
      'div',
      { className: 'tp-panel', 'data-testid': 'android-port-forwarding' },
      h(
        'div',
        { className: 'tp-panel-head' },
        h('h3', null, '端口转发（adb reverse / forward）'),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            disabled: portBusy,
            onClick: () => {
              void refreshPorts()
            },
          },
          portBusy ? '刷新中…' : '刷新规则',
        ),
      ),
      h(
        'div',
        { className: 'tp-row tp-gap-2 tp-flex-wrap tp-items-center', style: { padding: '14px 18px 12px' } },
        h('input', {
          className: 'tp-input',
          style: { width: 170 },
          value: portSerial,
          placeholder: '设备序列号（如 emulator-5554）',
          'aria-label': '端口转发设备序列号',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPortSerial(event.target.value),
        }),
        h(
          Select,
          {
            className: 'tp-select',
            value: portDirection,
            'aria-label': '端口转发方向',
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
              setPortDirection(event.target.value as 'reverse' | 'forward'),
          },
          h('option', { value: 'reverse' }, 'reverse（手机访问电脑端口）'),
          h('option', { value: 'forward' }, 'forward（电脑访问手机端口）'),
        ),
        h('input', {
          className: 'tp-input',
          style: { width: 100 },
          value: portLocal,
          placeholder: '宿主机端口',
          'aria-label': '宿主机端口',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPortLocal(event.target.value),
        }),
        h('input', {
          className: 'tp-input',
          style: { width: 100 },
          value: portRemote,
          placeholder: '设备端口',
          'aria-label': '设备端口',
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setPortRemote(event.target.value),
        }),
        h(
          'button',
          {
            type: 'button',
            className: 'tp-btn tp-btn-sm',
            disabled: portBusy,
            onClick: () => {
              void addPortRule()
            },
          },
          '添加转发',
        ),
      ),
      portMsg ? h('div', { className: 'tp-hint tp-px-4 tp-pb-3' }, portMsg) : null,
      portRules.reverse.length === 0 && portRules.forward.length === 0
        ? h(
            'div',
            { className: 'tp-hint tp-px-4 tp-pb-3' },
            '暂无活动端口转发规则；可将宿主机 7801 或后端端口 reverse 到设备，方便移动端直连本机服务与 Mock。',
          )
        : h(
            TableFrame,
            {
              className: 'tp-table',
              tableId: 'app-simulator-ports',
              columns: [
                { label: '方向', width: '18%', align: 'center', compact: true, narrow: 'badge' },
                { label: '设备', width: '30%', align: 'left', narrow: 'secondary' },
                { label: '映射', width: '34%', align: 'left', narrow: 'primary' },
                { label: '操作', width: '18%', align: 'center' },
              ],
            },
            h(
              'tbody',
              null,
              [
                ...portRules.reverse.map((r) => ({ ...r, dir: 'reverse' as const })),
                ...portRules.forward.map((r) => ({ ...r, dir: 'forward' as const })),
              ].map((r, idx) =>
                h(
                  'tr',
                  { key: `${r.dir}-${r.serial}-${r.local}-${idx}` },
                  h('td', null, h('span', { className: 'tp-pill tp-pill-gray' }, r.dir)),
                  h('td', { className: 'tp-mono' }, r.serial),
                  h('td', { className: 'tp-mono' }, `${r.local} → ${r.remote}`),
                  h(
                    'td',
                    null,
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'tp-btn tp-btn-sm tp-btn-danger',
                        disabled: portBusy,
                        onClick: () => {
                          void removePortRule(r.dir, r.serial, r.local)
                        },
                      },
                      '移除',
                    ),
                  ),
                ),
              ),
            ),
          ),
    )
  }

  return { PortForwardingPanel }
}
