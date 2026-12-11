/** Application frame shared by the regional modes: header, resizable side panels, map slot and a bottom bar. */
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useStoredNumber, useTheme } from '../ui'
import type { Theme } from '../ui'

export function useViewport() {
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => { const u = () => setWidth(window.innerWidth); window.addEventListener('resize', u); return () => window.removeEventListener('resize', u) }, [])
  return width
}

export default function Frame({ title, subtitle, nav, left, right, bottom, map, status, help, leftLabel = 'Setup', rightLabel = 'Results', disclaimer, rightKey, onInsets }: {
  title: string; subtitle: string; nav: ReactNode; left: ReactNode; right: ReactNode; bottom?: ReactNode; map: ReactNode; status?: ReactNode; help: ReactNode
  leftLabel?: string; rightLabel?: string; disclaimer: string; rightKey?: string; onInsets: (i: { left: number; right: number; top: number; bottom: number }) => void
}) {
  const width = useViewport()
  const phone = width < 760
  const [leftOpen, setLeftOpen] = useState(!phone)
  const [rightOpen, setRightOpen] = useState(width >= 1100)
  const [leftWidth, setLeftWidth] = useStoredNumber('rescuesim.leftWidth', 320, 260, 480)
  const [rightWidth, setRightWidth] = useStoredNumber('rescuesim.rightWidth', 360, 280, 560)
  const { theme, setTheme } = useTheme()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { onInsets(phone ? { left: 0, right: 0, top: 110, bottom: 90 } : { left: leftOpen ? leftWidth + 12 : 0, right: rightOpen ? rightWidth + 12 : 0, top: 100, bottom: bottom ? 150 : 30 }) },
    [phone, leftOpen, rightOpen, leftWidth, rightWidth, bottom !== undefined])
  // A new result opens the results panel; on a phone it replaces the setup sheet instead of stacking on it.
  useEffect(() => { if (rightKey) { setRightOpen(true); if (phone) setLeftOpen(false) } }, [rightKey])
  const resizer = (side: 'left' | 'right') => {
    const value = side === 'left' ? leftWidth : rightWidth, set = side === 'left' ? setLeftWidth : setRightWidth, sign = side === 'left' ? 1 : -1
    return <div className="resizer" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={'Resize ' + side + ' panel'} aria-valuenow={value}
      onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
        const from = event.clientX, element = event.currentTarget
        element.setPointerCapture(event.pointerId)
        const drag = (next: PointerEvent) => set(value + sign * (next.clientX - from))
        element.addEventListener('pointermove', drag)
        element.addEventListener('pointerup', () => element.removeEventListener('pointermove', drag), { once: true })
      }}
      onKeyDown={event => { if (event.key === 'ArrowLeft') set(value - sign * 20); if (event.key === 'ArrowRight') set(value + sign * 20) }} />
  }
  return <div className={'app regional' + (bottom ? ' has-playback' : '') + (leftOpen ? ' left-open' : '') + (rightOpen ? ' right-open' : '')} style={{ '--left': leftWidth + 'px', '--right': rightWidth + 'px' } as CSSProperties}>
    {map}
    <header className="top glass">
      <div className="brand"><span className="brand-mark" aria-hidden="true">+</span><div><h1>RescueSim</h1><p title={subtitle}>{subtitle}</p></div></div>
      {nav}
      <div className="top-actions">
        <button aria-pressed={leftOpen} onClick={() => { setLeftOpen(!leftOpen); if (phone) setRightOpen(false) }}>{leftLabel}</button>
        <button aria-pressed={rightOpen} onClick={() => { setRightOpen(!rightOpen); if (phone) setLeftOpen(false) }}>{rightLabel}</button>
        <select aria-label="Appearance" value={theme} onChange={event => setTheme(event.target.value as Theme)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select>
        <button onClick={() => dialog.current?.showModal()}>Help</button>
      </div>
    </header>
    {leftOpen && <aside className="panel left glass" aria-label={title + ' configuration'}>{left}{resizer('left')}</aside>}
    {rightOpen && <aside className="panel right glass" aria-label={title + ' results'}>{resizer('right')}
      <div className="panel-title"><h2>{rightLabel}</h2><button aria-label="Close panel" onClick={() => setRightOpen(false)}>×</button></div>
      <div className="panel-body">{right}</div></aside>}
    {status}
    {bottom}
    <p className="disclaimer glass">{disclaimer}</p>
    <dialog ref={dialog} className="help" aria-label="Help">{help}<button className="primary" onClick={() => dialog.current?.close()}>Close</button></dialog>
  </div>
}
