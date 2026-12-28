import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Marked, type Renderer, type Tokens } from 'marked';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import { t } from '../i18n';
import { Empty, cx } from '../components/ui';
import navSource from '../../../docs/nav.json';

/**
 * The documentation, inside the web app. The Markdown files in docs/ are built in, so what is shown always
 * fits the version that runs. The same files make the GitHub Pages site (docs/.vitepress).
 */
const sources = import.meta.glob<string>(['../../../docs/**/*.md', '!**/node_modules/**', '!**/.vitepress/**'], {
  eager: true,
  query: '?raw',
  import: 'default',
});
const images = import.meta.glob<string>(
  ['../../../docs/**/*.{jpg,jpeg,png,svg,webp}', '!**/node_modules/**', '!**/.vitepress/**'],
  { eager: true, query: '?url', import: 'default' },
);

const ROOT = '../../../docs/';
const BASE = '/docs';

type Heading = { level: number; text: string; id: string };
type Page = { path: string; title: string; section: string; source: string; text: string };

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`|[\]!-]+/g, ' ')
    .replace(/\s+/g, ' ');

const pages: Page[] = (navSource as { title: string; pages: string[] }[]).flatMap((s) =>
  s.pages.flatMap((path) => {
    const source = sources[`${ROOT}${path}.md`];
    if (source === undefined) return [];
    return [
      { path, section: s.title, source, title: /^#\s+(.+)$/m.exec(source)?.[1].trim() ?? path, text: plain(source) },
    ];
  }),
);
const byPath = new Map(pages.map((p) => [p.path, p]));
const urlOf = (path: string) => (path === 'index' ? BASE : `${BASE}/${path}`);

/** Resolves `../admin/mail.md` as seen from the folder of the page that links to it. */
function resolve(from: string, href: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const seg of href.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

const CALLOUT = /^\s*<p>\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\]\s*(?:<br\s*\/?>)?\s*/;
const CALLOUT_NAME: Record<string, string> = {
  NOTE: 'Note',
  TIP: 'Tip',
  WARNING: 'Warning',
  IMPORTANT: 'Important',
  CAUTION: 'Caution',
};

function render(page: Page): { html: string; headings: Heading[] } {
  const headings: Heading[] = [];
  const used = new Map<string, number>();
  const md = new Marked({ gfm: true });
  md.use({
    renderer: {
      heading(this: Renderer, { tokens, depth }: Tokens.Heading) {
        const inner = this.parser.parseInline(tokens);
        let id = slug(inner) || 'section';
        const n = used.get(id) ?? 0;
        used.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        if (depth > 1 && depth < 4) headings.push({ level: depth, text: inner.replace(/<[^>]+>/g, ''), id });
        return `<h${depth} id="${id}">${inner}${depth > 1 ? `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>` : ''}</h${depth}>`;
      },
      link(this: Renderer, { href, tokens }: Tokens.Link) {
        const inner = this.parser.parseInline(tokens);
        if (/^[a-z][a-z0-9+.-]*:/i.test(href))
          return `<a href="${escape(href)}" target="_blank" rel="noreferrer">${inner}</a>`;
        if (href.startsWith('#')) return `<a href="${escape(href)}">${inner}</a>`;
        const [file, hash] = href.split('#');
        const target = resolve(page.path, file.replace(/\.md$/, ''));
        return `<a href="${escape(urlOf(target) + (hash ? `#${hash}` : ''))}" data-doc>${inner}</a>`;
      },
      image({ href, text }: Tokens.Image) {
        const src = images[`${ROOT}${resolve(page.path, href)}`];
        return src ? `<img src="${escape(src)}" alt="${escape(text)}" loading="lazy">` : '';
      },
      table(this: Renderer, token: Tokens.Table) {
        const cell = (c: Tokens.TableCell, tag: string) =>
          `<${tag}${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        return `<div class="table-wrap"><table><thead><tr>${token.header.map((c) => cell(c, 'th')).join('')}</tr></thead><tbody>${token.rows.map((r) => `<tr>${r.map((c) => cell(c, 'td')).join('')}</tr>`).join('')}</tbody></table></div>`;
      },
      blockquote(this: Renderer, { tokens }: Tokens.Blockquote) {
        const body: string = this.parser.parse(tokens);
        const m = CALLOUT.exec(body);
        if (!m) return `<blockquote>${body}</blockquote>`;
        return `<div class="callout callout-${m[1].toLowerCase()}"><p class="callout-title">${CALLOUT_NAME[m[1]]}</p><p>${body.slice(m[0].length)}</div>`;
      },
      // The pages are written without HTML. Anything that looks like a tag is shown as text.
      html({ text }: Tokens.HTML | Tokens.Tag) {
        return escape(text);
      },
    },
  });
  return { html: md.parse(page.source, { async: false }), headings };
}

function useSearch(query: string) {
  return useMemo(() => {
    const words = query
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 1);
    if (!words.length) return null;
    return pages
      .map((p) => {
        const title = p.title.toLowerCase(),
          text = p.text.toLowerCase();
        if (!words.every((w) => title.includes(w) || text.includes(w))) return null;
        const at = text.indexOf(words[0]);
        const start = Math.max(0, at - 50);
        return {
          page: p,
          score: words.filter((w) => title.includes(w)).length,
          snippet: at < 0 ? '' : `${start ? '…' : ''}${p.text.slice(start, at + 110).trim()}…`,
        };
      })
      .filter((x) => x !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
  }, [query]);
}

export default function Docs() {
  const loc = useLocation();
  const nav = useNavigate();
  const [query, setQuery] = useState('');
  const article = useRef<HTMLElement>(null);
  const path = decodeURIComponent(loc.pathname.slice(BASE.length).replace(/^\/|\/$/g, '')) || 'index';
  const page = byPath.get(path);
  const doc = useMemo(() => (page ? render(page) : null), [page]);
  const results = useSearch(query);
  const index = page ? pages.indexOf(page) : -1;
  const prev = index > 0 ? pages[index - 1] : null,
    next = index >= 0 && index < pages.length - 1 ? pages[index + 1] : null;

  // A new page starts at the top, a link to a section goes to that section.
  useEffect(() => {
    const id = decodeURIComponent(loc.hash.slice(1));
    const el = id ? document.getElementById(id) : null;
    if (el) el.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [path, loc.hash]);

  // Links between pages stay inside the app instead of loading it again.
  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a || !a.hasAttribute('data-doc') || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    void nav(a.getAttribute('href')!);
  };

  const sections = (navSource as { title: string; pages: string[] }[]).map((s) => ({
    title: s.title,
    pages: s.pages.map((p) => byPath.get(p)).filter((p) => !!p),
  }));
  const item = (p: Page) => (
    <Link
      key={p.path}
      to={urlOf(p.path)}
      onClick={() => setQuery('')}
      aria-current={p.path === path ? 'page' : undefined}
      className={cx(
        'block rounded-md px-2.5 py-1 text-sm',
        p.path === path
          ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
          : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70',
      )}
    >
      {p.title}
    </Link>
  );

  return (
    <div className="gap-8 lg:flex">
      <aside className="no-print mb-6 shrink-0 lg:sticky lg:top-20 lg:mb-0 lg:max-h-[calc(100vh-6rem)] lg:w-60 lg:overflow-y-auto lg:pr-1">
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-zinc-400" />
          <input
            className="input pl-9"
            type="search"
            placeholder={t('Search the documentation…')}
            aria-label={t('Search the documentation…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {results ? (
          <div className="space-y-1">
            {results.length === 0 && (
              <p className="px-2.5 py-1 text-sm text-zinc-500 dark:text-zinc-400">{t('Nothing found.')}</p>
            )}
            {results.map((r) => (
              <Link
                key={r.page.path}
                to={urlOf(r.page.path)}
                onClick={() => setQuery('')}
                className="block rounded-md px-2.5 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
              >
                <span className="block text-sm font-medium">{r.page.title}</span>
                <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">{r.page.section}</span>
                {r.snippet && (
                  <span className="mt-0.5 line-clamp-2 block text-xs text-zinc-500 dark:text-zinc-400">
                    {r.snippet}
                  </span>
                )}
              </Link>
            ))}
          </div>
        ) : (
          <nav aria-label={t('Documentation')} className="hidden lg:block">
            {sections.map((s) => (
              <div key={s.title} className="mb-4">
                <div className="mb-1 px-2.5 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                  {s.title}
                </div>
                <div className="space-y-0.5">{s.pages.map(item)}</div>
              </div>
            ))}
          </nav>
        )}
        {!results && (
          <select
            className="input lg:hidden"
            aria-label={t('Documentation')}
            value={path}
            onChange={(e) => nav(urlOf(e.target.value))}
          >
            {sections.map((s) => (
              <optgroup key={s.title} label={s.title}>
                {s.pages.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </aside>

      <div className="min-w-0 flex-1">
        {!page || !doc ? (
          <Empty
            title={t('Page not found')}
            action={
              <Link className="text-sm text-brand-600 underline dark:text-brand-400" to={BASE}>
                {t('Documentation')}
              </Link>
            }
          />
        ) : (
          <>
            <p className="mb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">{page.section}</p>
            <article ref={article} className="docs" onClick={onClick} dangerouslySetInnerHTML={{ __html: doc.html }} />
            <div className="no-print mt-10 grid gap-3 border-t pt-5 sm:grid-cols-2">
              {prev ? (
                <Link
                  to={urlOf(prev.path)}
                  className="card flex items-center gap-3 px-4 py-3 text-sm hover:border-brand-400"
                >
                  <ArrowLeft className="size-4 shrink-0 text-zinc-400" />
                  <span className="min-w-0">
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">{t('Previous')}</span>
                    <span className="block truncate font-medium">{prev.title}</span>
                  </span>
                </Link>
              ) : (
                <span />
              )}
              {next && (
                <Link
                  to={urlOf(next.path)}
                  className="card flex items-center justify-end gap-3 px-4 py-3 text-right text-sm hover:border-brand-400"
                >
                  <span className="min-w-0">
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">{t('Next')}</span>
                    <span className="block truncate font-medium">{next.title}</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-zinc-400" />
                </Link>
              )}
            </div>
          </>
        )}
      </div>

      {doc && doc.headings.length > 1 && (
        <aside className="no-print hidden w-52 shrink-0 xl:block">
          <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto">
            <div className="mb-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
              {t('On this page')}
            </div>
            <ul className="space-y-1 border-l text-sm">
              {doc.headings.map((h) => (
                <li key={h.id}>
                  <a
                    href={`#${h.id}`}
                    className={cx(
                      '-ml-px block border-l border-transparent py-0.5 text-zinc-500 hover:border-brand-500 hover:text-brand-700 dark:hover:text-brand-300 dark:text-zinc-400',
                      h.level === 3 ? 'pl-6 text-xs' : 'pl-3',
                    )}
                  >
                    {h.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      )}
    </div>
  );
}
