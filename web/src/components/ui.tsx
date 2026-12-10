import {
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react'
import { cachedAvatar, loadAvatar } from '../api'
import { colorFor, initials } from '../util'

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

export function Button({
  variant = 'primary',
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'danger-ghost'
}) {
  const styles = {
    primary: 'bg-hearth-700 text-white hover:bg-hearth-800',
    secondary: 'bg-white text-stone-800 ring-1 ring-stone-300 hover:bg-stone-100',
    danger: 'bg-white text-red-700 ring-1 ring-red-300 hover:bg-red-50',
    ghost: 'text-stone-600 hover:bg-stone-200/60',
    'danger-ghost': 'text-red-700 hover:bg-red-50',
  }[variant]
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
        styles,
        className,
      )}
    />
  )
}

/**
 * One look for every text box, dropdown and date picker. The default size stays 16px on phones, because iOS zooms the
 * page when you focus anything smaller; the "sm" and "xs" variants are for tight spots such as a row of controls.
 */
const inputSizes = {
  md: 'px-3 py-2 text-base sm:text-sm',
  sm: 'px-2 py-2 text-base sm:text-sm',
  xs: 'px-2 py-1 text-base sm:text-xs',
}
type InputSize = keyof typeof inputSizes
const inputClass = (size: InputSize, className?: string) =>
  cx(
    'rounded-lg border border-stone-300 bg-white outline-none focus:border-hearth-600 focus:ring-2 focus:ring-hearth-100',
    inputSizes[size],
    className,
  )

export const Select = ({
  variant = 'md',
  className,
  ...p
}: SelectHTMLAttributes<HTMLSelectElement> & { variant?: InputSize }) => (
  <select {...p} className={inputClass(variant, className)} />
)

export const DateInput = ({
  variant = 'md',
  className,
  ...p
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { variant?: InputSize }) => (
  <input {...p} type="date" className={inputClass(variant, className)} />
)

export function Field({ label, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-stone-700">{label}</span>
      <input {...p} className={inputClass('md', 'w-full')} />
      {hint && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
    </label>
  )
}

export const Card = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx('rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200', className)}>{children}</div>
)

export const Badge = ({
  children,
  tone = 'gray',
}: {
  children: ReactNode
  tone?: 'gray' | 'green' | 'amber' | 'red'
}) => (
  <span
    className={cx(
      'rounded-full px-2 py-0.5 text-xs font-medium',
      {
        gray: 'bg-stone-100 text-stone-600',
        green: 'bg-emerald-100 text-emerald-800',
        amber: 'bg-amber-100 text-amber-800',
        red: 'bg-red-100 text-red-800',
      }[tone],
    )}
  >
    {children}
  </span>
)

/** A member's photo (`at` is their avatar_at), or coloured initials without one. */
export function Avatar({ id, name, at, size = 36 }: { id: string; name: string; at?: string | null; size?: number }) {
  const [url, setUrl] = useState(cachedAvatar(id, at ?? null))
  useEffect(() => {
    let live = true
    setUrl(cachedAvatar(id, at ?? null))
    loadAvatar(id, at ?? null).then((u) => live && setUrl(u ?? undefined))
    return () => void (live = false)
  }, [id, at])
  return (
    <span
      className="inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-cover bg-center font-semibold text-white"
      style={{
        background: url ? `center / cover url(${url})` : colorFor(id),
        width: size,
        height: size,
        fontSize: size * 0.38,
      }}
    >
      {!url && initials(name)}
    </span>
  )
}

export const PageTitle = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="mb-4 flex items-center justify-between gap-3">
    <h1 className="text-xl font-semibold">{children}</h1>
    {action}
  </div>
)

export const BatteryText = ({ level }: { level: number | null | undefined }) =>
  level == null ? null : (
    <span className={level < 0.2 ? 'text-red-600' : 'text-stone-500'}>{Math.round(level * 100)}%</span>
  )

/** Run an async action with busy + error state, for forms and buttons. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

export const ErrorText = ({ children }: { children: ReactNode }) =>
  children ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{children}</p> : null
