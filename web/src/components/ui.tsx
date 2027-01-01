import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { notifyManager, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Copy, Loader2, X, XCircle } from 'lucide-react';
import { ApiError, errorText } from '../api';
import { t } from '../i18n';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
/**
 * A stored value as a field shows it. Text and numbers go in as they are, nothing shows as empty, and anything else is
 * written out, which is what React does with it as well.
 */
export const shown = (v: unknown): string | number =>
  typeof v === 'string' || typeof v === 'number' ? v : String(v ?? '');

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
};
export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  icon,
  children,
  className,
  disabled,
  ...rest
}: BtnProps) {
  const styles = {
    primary: 'bg-brand-600 text-white hover:bg-brand-700 shadow-xs',
    secondary:
      'border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50 shadow-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800',
    ghost: 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800',
    danger: 'bg-red-600 text-white hover:bg-red-700 shadow-xs',
  }[variant];
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-sm',
        styles,
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

const COLORS: Record<string, string> = {
  gray: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-400',
  blue: 'bg-sky-50 text-sky-700 ring-1 ring-sky-600/15 dark:bg-sky-500/10 dark:text-sky-400',
  amber: 'bg-amber-50 text-amber-800 ring-1 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-400',
  orange: 'bg-orange-50 text-orange-700 ring-1 ring-orange-600/20 dark:bg-orange-500/10 dark:text-orange-400',
  red: 'bg-red-50 text-red-700 ring-1 ring-red-600/15 dark:bg-red-500/10 dark:text-red-400',
  purple: 'bg-violet-50 text-violet-700 ring-1 ring-violet-600/15 dark:bg-violet-500/10 dark:text-violet-400',
};
export function Badge({ color = 'gray', children, title }: { color?: string; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        COLORS[color] || COLORS.gray,
      )}
    >
      {children}
    </span>
  );
}

export function Card({
  title,
  actions,
  children,
  className,
  pad = true,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  pad?: boolean;
}) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={pad ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

// Dialogs can sit on top of each other, for example a confirmation over a form. Escape closes only the one on top.
const openDialogs: object[] = [];

/** `confirmClose` is a question to ask before the dialog closes by Escape, the backdrop or the cross: set it while there are unsaved changes. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  confirmClose,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  confirmClose?: string | false | null;
}) {
  // The title is the name of the dialog: what a screen reader says when the dialog opens, and what tells two open
  // dialogs apart. It is tied to the heading and not copied as text, because a title may be more than text.
  const titleId = useId();
  const close = useCallback(async () => {
    if (!confirmClose || (await ask({ title: confirmClose, action: t('Discard'), danger: true }))) onClose();
  }, [confirmClose, onClose]);
  useEffect(() => {
    const me = {};
    openDialogs.push(me);
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openDialogs[openDialogs.length - 1] === me) void close();
    };
    window.addEventListener('keydown', h);
    return () => {
      window.removeEventListener('keydown', h);
      openDialogs.splice(openDialogs.indexOf(me), 1);
    };
  }, [close]);
  // Drawn at the end of the page and not where it is opened. A part of the page that is a layer of its own (a column
  // that stays in view while the rest scrolls, a row that is dimmed) would keep the dialog inside that layer, under
  // whatever is drawn after it: the sidebar, the top bar, the next column.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-950/50 p-4 backdrop-blur-xs sm:p-8"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) void close();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx('card w-full shadow-2xl', wide ? 'max-w-3xl' : 'max-w-xl')}
      >
        <header className="flex items-center justify-between border-b px-5 py-3.5">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <button
            onClick={() => void close()}
            aria-label={t('Close')}
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="size-4" />
          </button>
        </header>
        {children !== null && children !== undefined && children !== false && (
          <div className="max-h-[70vh] overflow-y-auto p-5">{children}</div>
        )}
        {footer && <footer className="flex justify-end gap-2 border-t px-5 py-3.5">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

// ----- asking before something that is hard to undo -----

export type Question = { title: string; body?: ReactNode; action?: string; danger?: boolean };
let host: ((q: Question) => Promise<boolean>) | null = null;

/**
 * Asks in a dialog of the application and resolves to the answer. Pass a title that names the thing ("Delete RSK-0003?")
 * and a body that says what follows from it. A plain string is shown as the question under a neutral title.
 */
export function ask(q: Question | string): Promise<boolean> {
  const question = typeof q === 'string' ? { title: t('Please confirm'), body: q } : q;
  return host ? host(question) : Promise.resolve(window.confirm(question.title));
}

function ConfirmHost() {
  const [q, setQ] = useState<(Question & { done: (ok: boolean) => void }) | null>(null);
  useEffect(() => {
    host = (x) => new Promise((done) => setQ({ ...x, done }));
    return () => {
      host = null;
    };
  }, []);
  if (!q) return null;
  const answer = (ok: boolean) => {
    q.done(ok);
    setQ(null);
  };
  return (
    <Modal
      title={q.title}
      onClose={() => answer(false)}
      footer={
        <>
          <Button onClick={() => answer(false)}>{t('Cancel')}</Button>
          <Button autoFocus variant={q.danger === false ? 'primary' : 'danger'} onClick={() => answer(true)}>
            {q.action ?? t('Confirm')}
          </Button>
        </>
      }
    >
      {q.body ? <div className="text-sm whitespace-pre-line text-zinc-600 dark:text-zinc-300">{q.body}</div> : null}
    </Modal>
  );
}

export function FormRow({
  label,
  children,
  hint,
  required,
}: {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  required?: boolean;
}) {
  // A click on the caption, the hint or empty space would press the first button or checkbox of a group inside, so it is stopped there.
  // Above a text field, a select or a text area it still puts the cursor in the field.
  const onClick = (e: React.MouseEvent<HTMLLabelElement>) => {
    const inside = (e.target as HTMLElement).closest('button, input, select, textarea, a, label');
    if (inside !== e.currentTarget) {
      // A button that its own click removes (a search result that is picked, the cross of a chip) is gone by the time
      // the label handles the click. Safari then no longer sees that the click was on a button and presses the first
      // button of the row: the person just picked was removed again. A plain button has no default action, so
      // cancelling the click costs nothing and keeps the label out of it.
      if (inside instanceof HTMLButtonElement && inside.type === 'button') e.preventDefault();
      return;
    }
    const first = e.currentTarget.querySelector<HTMLElement>('button, input:not([type=hidden]), select, textarea');
    if (
      first &&
      (first.tagName === 'BUTTON' ||
        (first.tagName === 'INPUT' &&
          ['checkbox', 'radio', 'button', 'submit'].includes((first as HTMLInputElement).type)))
    )
      e.preventDefault();
  };
  return (
    <label className="block" onClick={onClick}>
      <span className="label">
        {label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>}
    </label>
  );
}

/** `name` says what a switch without a `label` switches, for a screen reader: the title next to it, as a rule. */
export function Toggle({
  checked,
  onChange,
  label,
  name,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  name?: string;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={name}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative h-5 w-9 shrink-0 rounded-full transition',
          checked ? 'bg-brand-600' : 'bg-zinc-300 dark:bg-zinc-700',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition',
            checked && 'translate-x-4',
          )}
        />
      </button>
      {label}
    </label>
  );
}

/**
 * Shown while a page waits for its data. A page that waits for a request that has failed would wait forever, so the
 * spinner looks at the requests on screen itself: when one has failed and nothing is loading any more, it says what
 * went wrong and offers to try again.
 */
export function Spinner() {
  const qc = useQueryClient();
  const cache = qc.getQueryCache();
  const stuck = (q: { state: { status: string; data: unknown } }) =>
    q.state.status === 'error' && q.state.data === undefined;
  const error = useSyncExternalStore(
    useCallback((cb: () => void) => cache.subscribe(notifyManager.batchCalls(cb)), [cache]),
    () => (qc.isFetching() ? null : (cache.findAll({ type: 'active', predicate: stuck })[0]?.state.error ?? null)),
  );
  if (!error)
    return (
      <div className="flex justify-center p-10 text-zinc-400">
        <Loader2 className="size-6 animate-spin" />
      </div>
    );
  const status = error instanceof ApiError ? error.status : 0;
  return (
    <Empty
      title={t(
        status === 404 ? 'Not found' : status === 403 ? 'You do not have access to this.' : 'This could not be loaded.',
      )}
      hint={status === 404 || status === 403 ? undefined : errorText(error)}
      action={
        status === 404 || status === 403 ? undefined : (
          <Button onClick={() => qc.refetchQueries({ type: 'active', predicate: stuck })}>{t('Try again')}</Button>
        )
      }
    />
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-sm text-sm text-zinc-500 dark:text-zinc-400">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

/**
 * `locked`: entries that are set somewhere else. They are ticked, cannot be changed here and never enter `value`.
 * The value of an entry is shown next to its name and says where it comes from.
 */
export function MultiSelect({
  options,
  value,
  onChange,
  locked,
  lockedTitle,
}: {
  options: { id: string; name: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  locked?: Record<string, ReactNode>;
  lockedTitle?: string;
}) {
  return (
    <div className="max-h-44 overflow-y-auto rounded-lg border p-1.5">
      {options.length === 0 && <p className="px-2 py-1 text-sm text-zinc-500 dark:text-zinc-400">—</p>}
      {options.map((o) => {
        const fixed = !!locked && o.id in locked;
        return (
          <label
            key={o.id}
            title={fixed ? lockedTitle : undefined}
            className={cx(
              'flex items-center gap-2 rounded-md px-2 py-1 text-sm',
              fixed ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800',
            )}
          >
            <input
              type="checkbox"
              className="accent-brand-600"
              disabled={fixed}
              checked={fixed || value.includes(o.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))}
            />
            <span className={cx('min-w-0 flex-1', fixed && 'text-zinc-500 dark:text-zinc-400')}>{o.name}</span>
            {fixed && locked[o.id]}
          </label>
        );
      })}
    </div>
  );
}

// ----- toasts -----
type Toast = { id: number; kind: 'ok' | 'error'; text: string };
const ToastCtx = createContext<{ ok: (t: string) => void; error: (e: unknown) => void }>({
  ok: () => {},
  error: () => {},
});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'ok' ? 3000 : 7000);
  }, []);
  const ok = useCallback((text: string) => push('ok', text), [push]);
  const error = useCallback((e: unknown) => push('error', errorText(e)), [push]);
  return (
    <ToastCtx.Provider value={{ ok, error }}>
      {children}
      <ConfirmHost />
      <div className="no-print fixed right-4 bottom-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className="card flex items-start gap-2.5 p-3 text-sm shadow-lg">
            {i.kind === 'ok' ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" />
            ) : (
              <XCircle className="mt-0.5 size-4 shrink-0 text-red-500" />
            )}
            <span className="break-words">{i.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Renders a small, safe subset of Markdown: headings, lists, bold, italics, code and links. */
export function Markdown({ text }: { text: string }) {
  const esc = (s: string) =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      // What a template leaves to be filled in.
      .replace(/\[\[([^[\]]+)\]\]/g, '<mark>[[$1]]</mark>');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  let para: string[] = [];
  const flush = () => {
    if (para.length) {
      out.push(`<p>${para.map(inline).join('<br>')}</p>`);
      para = [];
    }
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
  };
  for (const line of text.split('\n')) {
    const h = /^(#{1,3})\s+(.*)$/.exec(line),
      ul = /^\s*[-*]\s+(.*)$/.exec(line),
      ol = /^\s*(\d{1,9})[.)]\s+(.*)$/.exec(line);
    if (h) {
      flush();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (ul || ol) {
      const kind = ul ? 'ul' : 'ol';
      if (para.length) {
        out.push(`<p>${para.map(inline).join('<br>')}</p>`);
        para = [];
      }
      if (list !== kind) {
        if (list) out.push(`</${list}>`);
        // A list that goes on after a heading or a paragraph keeps its numbers.
        out.push(ol && Number(ol[1]) !== 1 ? `<ol start="${Number(ol[1])}">` : `<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline(ul ? ul[1] : ol![2])}</li>`);
    } else if (!line.trim()) flush();
    else {
      if (list) {
        out.push(`</${list}>`);
        list = null;
      }
      para.push(line);
    }
  }
  flush();
  return <div className="prose-sm text-sm" dangerouslySetInnerHTML={{ __html: out.join('') }} />;
}

/** `label` says what the value is, for a screen reader, where the field does not sit inside the label of a form row. */
export function CopyField({ value, mono = true, label }: { value: string; mono?: boolean; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input
        className={cx('input', mono && 'font-mono text-xs')}
        aria-label={label}
        readOnly
        value={value}
        onFocus={(e) => e.target.select()}
      />
      <Button
        icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {t(copied ? 'Copied' : 'Copy')}
      </Button>
    </div>
  );
}
