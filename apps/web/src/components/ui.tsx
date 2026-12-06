import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes, InputHTMLAttributes } from 'react';

const cx = (...a: (string | false | undefined)[]) => a.filter(Boolean).join(' ');

export function Button({ variant = 'default', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'md' }) {
  const v = {
    default: 'bg-raised border-line-strong text-ink hover:bg-[#1f2328]',
    primary: 'bg-accent border-accent text-[#17130a] hover:bg-[#d6b46c] font-medium',
    ghost: 'bg-transparent border-transparent text-muted hover:text-ink hover:bg-raised',
    danger: 'bg-transparent border-line-strong text-bad hover:bg-[#2a1b1a]',
  }[variant];
  return <button {...p} className={cx('inline-flex items-center justify-center gap-1.5 rounded-md border transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer', size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3.5 text-sm', v, className)} />;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('rounded-lg border border-line bg-panel', className)}>{children}</section>;
}
export function CardTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return <div className="flex items-center justify-between px-4 pt-3 pb-2"><h3 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">{children}</h3>{right}</div>;
}

export function Badge({ tone = 'neutral', children, title }: { tone?: 'neutral' | 'good' | 'bad' | 'warn' | 'accent'; children: ReactNode; title?: string }) {
  const t = { neutral: 'text-muted border-line-strong', good: 'text-good border-[#2b4a38]', bad: 'text-bad border-[#552e2b]', warn: 'text-warn border-[#5a4620]', accent: 'text-accent border-accent-dim' }[tone];
  return <span title={title} className={cx('inline-flex items-center rounded border px-1.5 py-px text-[11px] leading-4 whitespace-nowrap', t)}>{children}</span>;
}

export function Dot({ tone, pulse }: { tone: 'good' | 'bad' | 'warn' | 'idle' | 'accent'; pulse?: boolean }) {
  const c = { good: 'bg-good', bad: 'bg-bad', warn: 'bg-warn', idle: 'bg-faint', accent: 'bg-accent' }[tone];
  return <span className={cx('inline-block size-2 rounded-full', c, pulse && 'pulse-dot')} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-faint">{hint}</span>}
    </label>
  );
}
const inputCls = 'w-full rounded-md border border-line-strong bg-bg px-2.5 h-9 text-sm text-ink placeholder:text-faint hover:border-faint disabled:opacity-50';
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, 'cursor-pointer', p.className)} />;
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(inputCls, 'h-auto py-2 resize-y', p.className)} />;

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-[#c8a45c]" />
      <span><span className="text-sm text-ink">{label}</span>{hint && <span className="block text-[11px] text-faint">{hint}</span>}</span>
    </label>
  );
}

export function Spinner() { return <span className="inline-block size-3.5 animate-spin rounded-full border-2 border-line-strong border-t-accent" />; }
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center gap-1 py-16 text-center"><div className="text-sm text-ink">{title}</div><div className="max-w-md text-xs text-muted">{children}</div></div>;
}
