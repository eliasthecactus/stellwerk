import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { CheckCircle2, Printer } from 'lucide-react';
import { api, errorText, ApiError } from '../api';
import { Logo, usePublicBranding } from '../branding';
import { setLocale, t, fmtDate, fmtDateTime } from '../i18n';
import { Button, FormRow, Spinner, cx } from '../components/ui';
import { AnswerList } from './Forms';
import type { FormAnswer, FormQuestion, PublicFormView } from '../../../server/src/shared';

function SignaturePad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
  }, []);
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const start = (e: React.PointerEvent) => {
    drawing.current = true;
    ref.current!.setPointerCapture(e.pointerId);
    const ctx = ref.current!.getContext('2d')!;
    const [x, y] = pos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = ref.current!.getContext('2d')!;
    const [x, y] = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    dirty.current = true;
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (dirty.current) onChange(ref.current!.toDataURL('image/png'));
  };
  const clear = () => {
    const c = ref.current!;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    dirty.current = false;
    onChange('');
  };
  return (
    <div>
      <canvas
        ref={ref}
        aria-label={t('Signature')}
        className="h-36 w-full touch-none rounded-lg border-2 border-dashed border-zinc-300 bg-white"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
      />
      <div className="mt-1 flex items-center justify-between text-xs text-zinc-500">
        <span>{t('Draw your signature in the box.')}</span>
        <button type="button" className="underline" onClick={clear}>
          {t('Clear')}
        </button>
      </div>
    </div>
  );
}

function Question({
  q,
  value,
  onChange,
}: {
  q: FormQuestion;
  value: FormAnswer | undefined;
  onChange: (v: FormAnswer) => void;
}) {
  // What a text field, a number field or a list shows: the answer if it is text or a number, else nothing.
  const typed = typeof value === 'string' || typeof value === 'number' ? value : '';
  const ticked = Array.isArray(value) ? value : [];
  const choice = (opt: string, multi: boolean) => {
    const on = multi ? ticked.includes(opt) : value === opt;
    return (
      <label
        key={opt}
        className={cx(
          'flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm',
          on ? 'border-brand-500 bg-brand-50' : 'border-zinc-300 hover:bg-zinc-50',
        )}
      >
        <input
          type={multi ? 'checkbox' : 'radio'}
          className="accent-brand-600"
          checked={on}
          onChange={() => onChange(multi ? (on ? ticked.filter((x) => x !== opt) : [...ticked, opt]) : opt)}
        />
        {opt}
      </label>
    );
  };
  switch (q.type) {
    case 'textarea':
      return <textarea className="input" rows={4} value={typed} onChange={(e) => onChange(e.target.value)} />;
    case 'select':
      return (
        <select className="input" value={typed} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">—</option>
          {q.options!.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    case 'radio':
      return <div className="space-y-1.5">{q.options!.map((o) => choice(o, false))}</div>;
    case 'checkbox':
      return <div className="space-y-1.5">{q.options!.map((o) => choice(o, true))}</div>;
    case 'yesno':
      return (
        <div className="flex gap-2">
          {(
            [
              [true, t('Yes')],
              [false, t('No')],
            ] as const
          ).map(([v, label]) => (
            <button
              key={String(v)}
              type="button"
              onClick={() => onChange(v)}
              className={cx(
                'rounded-lg border px-5 py-2 text-sm',
                value === v
                  ? 'border-brand-600 bg-brand-600 font-medium text-white'
                  : 'border-zinc-300 hover:bg-zinc-50',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      );
    case 'number':
      return (
        <input
          className="input"
          type="number"
          value={typed}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        />
      );
    case 'date':
      return <input className="input" type="date" value={typed} onChange={(e) => onChange(e.target.value || null)} />;
    default:
      return (
        <input
          className="input"
          type={q.type === 'email' ? 'email' : 'text'}
          value={typed}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

const Broken = ({ text }: { text: string }) => (
  <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-6 text-center text-zinc-600">{text}</div>
);

/** The page a supplier sees. It needs no account, only the personal link. */
export function PublicForm() {
  const { token } = useParams();
  const [view, setView] = useState<PublicFormView | null>(null);
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<Record<string, FormAnswer>>({});
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const branding = usePublicBranding();
  const load = () =>
    api<PublicFormView>(`/api/public/forms/${token}`)
      .then((v) => {
        setLocale(v.locale);
        setView(v);
        setAnswers(v.answers || {});
        setName((n) => n || v.recipientName || '');
      })
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? t('This link is not valid') : errorText(e)));
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    void load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <Broken text={error} />;
  if (!view) return <Spinner />;
  const form = view.form;
  // A copy whose form cannot be read has nothing to show.
  if (!form) return <Broken text={t('This link is not valid')} />;
  const done = view.status === 'submitted';
  const saveDraft = async () => {
    setBusy(true);
    try {
      await api(`/api/public/forms/${token}`, { method: 'PUT', body: { answers } });
      setNote({ ok: true, text: t('Draft saved') });
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    }
    setBusy(false);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      await api(`/api/public/forms/${token}/submit`, {
        body: { answers, signature: form.require_signature ? { name, image } : undefined },
      });
      await load();
      window.scrollTo(0, 0);
    } catch (err) {
      setNote({ ok: false, text: errorText(err) });
    }
    setBusy(false);
  };
  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-8 text-zinc-900 sm:py-12">
      <div className="mx-auto max-w-2xl">
        <div className="mb-5 flex items-center gap-2 text-sm font-semibold text-brand-700">
          <Logo branding={branding} size={28} theme="light" />
          {view.orgName}
        </div>
        <div className="card p-6 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">{form.name}</h1>
          {done ? (
            <>
              <div className="mt-4 flex items-start gap-3 rounded-lg bg-emerald-50 p-4 text-emerald-800">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
                <div>
                  <div className="font-medium">{t('Thank you. Your answers have been submitted.')}</div>
                  <div className="mt-0.5 text-sm tabular-nums">{fmtDateTime(view.submittedAt)}</div>
                </div>
              </div>
              <div className="mt-6">
                <AnswerList fields={form.fields} answers={view.answers} />
              </div>
              {view.signature && (
                <div className="mt-6 border-t pt-5">
                  <div className="label">{t('Signature')}</div>
                  <img src={view.signature.image} alt={t('Signature')} className="h-24 rounded-lg border bg-white" />
                  <div className="mt-1 text-sm">
                    {view.signature.name} · <span className="tabular-nums">{fmtDateTime(view.signature.signedAt)}</span>
                  </div>
                </div>
              )}
              <div className="mt-5 font-mono text-[11px] break-all text-zinc-500">
                {t('Seal')}: {view.seal}
              </div>
              <Button className="no-print mt-5" icon={<Printer className="size-4" />} onClick={() => window.print()}>
                {t('Print')}
              </Button>
            </>
          ) : (
            <form onSubmit={submit}>
              {form.intro && (
                <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-zinc-600">{form.intro}</p>
              )}
              {view.message && (
                <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm whitespace-pre-wrap text-brand-900">
                  {view.message}
                </p>
              )}
              {view.dueDate && (
                <p className="mt-3 text-sm font-medium">
                  {t('Please answer by')} {fmtDate(view.dueDate)}.
                </p>
              )}
              <div className="mt-6 space-y-5">
                {form.fields.map((q, i) => {
                  if (q.type === 'section')
                    return (
                      <h2 key={i} className="border-b pt-3 pb-2 text-base font-semibold">
                        {q.label}
                      </h2>
                    );
                  if (q.type === 'info')
                    return (
                      <p key={i} className="rounded-lg bg-zinc-100 p-3 text-sm text-zinc-700">
                        {q.label}
                      </p>
                    );
                  return (
                    <FormRow
                      key={i}
                      label={<span className="text-sm font-medium text-zinc-900">{q.label}</span>}
                      required={q.required}
                      hint={q.help}
                    >
                      <Question
                        q={q}
                        value={answers[q.key]}
                        onChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v }))}
                      />
                    </FormRow>
                  );
                })}
              </div>
              {form.require_signature && (
                <div className="mt-8 space-y-4 border-t pt-6">
                  <h2 className="text-base font-semibold">{t('Signature')}</h2>
                  <FormRow label={t('Full name')} required>
                    <input
                      className="input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoComplete="name"
                    />
                  </FormRow>
                  <SignaturePad onChange={setImage} />
                </div>
              )}
              {note && (
                <div
                  role="status"
                  className={cx(
                    'mt-5 rounded-lg px-3 py-2 text-sm',
                    note.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700',
                  )}
                >
                  {note.text}
                </div>
              )}
              <div className="mt-6 flex flex-wrap justify-end gap-2">
                <Button onClick={saveDraft} disabled={busy}>
                  {t('Save draft')}
                </Button>
                <Button variant="primary" type="submit" loading={busy}>
                  {t(form.require_signature ? 'Sign and submit' : 'Submit')}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
