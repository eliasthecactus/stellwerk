// The dialog that sends a form to somebody. It opens from the forms and from a supplier, so it is apart from the form
// pages, which are only loaded when opened.
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Copy, Send } from 'lucide-react';
import { api, recOf, type Rec } from '../api';
import type { FormSummary } from '../../../server/src/shared';
import { t } from '../i18n';
import { Button, FormRow, Modal, Toggle, useToast } from './ui';

/** The contact a supplier's record names, to whom a form usually goes. */
const contactOf = (r: Rec | undefined) =>
  r ? recOf<{ contact_name: string; contact_email: string }>(r).data : undefined;

export function SendFormModal({ record, formId, onClose }: { record?: Rec; formId?: string; onClose: () => void }) {
  const toast = useToast();
  const forms = useQuery({ queryKey: ['forms'], queryFn: () => api<FormSummary[]>('/api/forms') });
  const suppliers = useQuery({
    queryKey: ['records', 'suppliers', 'pick'],
    queryFn: () => api<{ items: Rec[] }>('/api/records/suppliers?limit=500&sort=title&order=asc'),
    enabled: !record,
  });
  const [d, setD] = useState({
    formId: formId || '',
    recordId: record?.id || '',
    recipientName: contactOf(record)?.contact_name || '',
    recipientEmail: contactOf(record)?.contact_email || '',
    dueDate: '',
    message: '',
    notify: true,
  });
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const send = useMutation({
    mutationFn: () =>
      api<{ url: string }>('/api/form-requests', {
        body: { ...d, recordId: d.recordId || null, dueDate: d.dueDate || null },
      }),
    onSuccess: (r) => setUrl(r.url),
    onError: toast.error,
  });
  const active = (forms.data || []).filter((f) => f.active);
  useEffect(() => {
    if (!d.formId && active.length) setD((x) => ({ ...x, formId: active[0].id }));
  }, [active.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickSupplier = (id: string) => {
    const s = suppliers.data?.items.find((x) => x.id === id);
    setD({
      ...d,
      recordId: id,
      recipientName: contactOf(s)?.contact_name || d.recipientName,
      recipientEmail: contactOf(s)?.contact_email || d.recipientEmail,
    });
  };
  if (url) {
    return (
      <Modal
        title={t('Personal link')}
        onClose={onClose}
        footer={
          <Button variant="primary" onClick={onClose}>
            {t('Close')}
          </Button>
        }
      >
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
          {d.notify && d.recipientEmail ? `${t('Sent')}: ${d.recipientEmail}` : ''}
        </p>
        <div className="flex gap-2">
          <input className="input font-mono text-xs" readOnly value={url} onFocus={(e) => e.target.select()} />
          <Button
            icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            onClick={() => {
              void navigator.clipboard.writeText(url);
              setCopied(true);
            }}
          >
            {t(copied ? 'Copied' : 'Copy')}
          </Button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      title={t('Send form')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            icon={<Send className="size-4" />}
            loading={send.isPending}
            disabled={!d.formId}
            onClick={() => send.mutate()}
          >
            {t('Send')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormRow label={t('Form')}>
          <select className="input" value={d.formId} onChange={(e) => setD({ ...d, formId: e.target.value })}>
            {active.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </FormRow>
        {!record && (
          <FormRow label={t('Supplier')}>
            <select className="input" value={d.recordId} onChange={(e) => pickSupplier(e.target.value)}>
              <option value="">{t('None')}</option>
              {(suppliers.data?.items || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.ref} {s.title}
                </option>
              ))}
            </select>
          </FormRow>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label={t('Recipient name')}>
            <input
              className="input"
              value={d.recipientName}
              onChange={(e) => setD({ ...d, recipientName: e.target.value })}
            />
          </FormRow>
          <FormRow label={t('Recipient email')}>
            <input
              className="input"
              type="email"
              value={d.recipientEmail}
              onChange={(e) => setD({ ...d, recipientEmail: e.target.value })}
            />
          </FormRow>
        </div>
        <FormRow label={t('Due date')}>
          <input
            className="input sm:w-1/2"
            type="date"
            value={d.dueDate}
            onChange={(e) => setD({ ...d, dueDate: e.target.value })}
          />
        </FormRow>
        <FormRow label={t('Message')}>
          <textarea
            className="input"
            rows={3}
            value={d.message}
            onChange={(e) => setD({ ...d, message: e.target.value })}
          />
        </FormRow>
        <Toggle
          checked={d.notify}
          onChange={(v) => setD({ ...d, notify: v })}
          label={t('Send a copy of the link by mail')}
        />
      </div>
    </Modal>
  );
}
