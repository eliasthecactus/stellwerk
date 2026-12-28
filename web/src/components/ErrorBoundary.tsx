import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { t } from '../i18n';
import { Button } from './ui';

/**
 * After an update, a browser tab that was open before still asks for the files of the previous version, and they
 * are gone. Chrome, Firefox and Safari each report this in their own words; `ChunkLoadError` is the name other
 * bundlers give it.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === 'ChunkLoadError') return true;
  return (
    typeof message === 'string' &&
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(
      message,
    )
  );
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message ? `${error.name}: ${error.message}` : error.name;
  try {
    return String(error);
  } catch {
    return '';
  }
}

type Props = {
  children: ReactNode;
  /** A shown error is cleared when this value changes: what is behind the boundary is another page now. */
  resetKey?: string;
  /** Centres the card on an empty screen, for pages that have no layout around them. */
  screen?: boolean;
};
// Anything can be thrown, also `null`, so the error is kept in a box of its own.
type State = { caught: { error: unknown } | null; resetKey?: string };

/**
 * Catches an error thrown while rendering what is inside, so that it takes down this part of the screen only and
 * not the whole application. Errors in event handlers and in requests do not come here: they are shown as toasts.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { caught: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { caught: { error } };
  }

  // A `key` on the boundary would clear the error as well, but it would also build every page anew on each
  // navigation, and a page such as the list of a register stays in place from one register to the next.
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { caught: null, resetKey: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('A page failed to render.', error, info.componentStack);
  }

  render() {
    const { caught } = this.state;
    if (!caught) return this.props.children;
    const outdated = isChunkLoadError(caught.error);
    const message = messageOf(caught.error);
    return (
      <div
        className={
          this.props.screen ? 'flex min-h-screen items-center justify-center p-4' : 'flex justify-center px-4 py-10'
        }
      >
        <section role="alert" className="card w-full max-w-lg p-6">
          <h1 className="text-base font-semibold">
            {t(outdated ? 'A new version was installed' : 'Something went wrong')}
          </h1>
          <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">
            {t(
              outdated
                ? 'This page belongs to the previous version and can no longer be loaded. Reload the page to continue.'
                : 'This page could not be displayed. Reloading it usually helps.',
            )}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button variant="primary" icon={<RotateCw className="size-4" />} onClick={() => window.location.reload()}>
              {t('Reload the page')}
            </Button>
            {/* A plain link: it loads the application anew, which also works where no router is left to ask. */}
            {window.location.pathname !== '/' && (
              <a href="/" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
                {t('Go to the dashboard')}
              </a>
            )}
          </div>
          {message && (
            <details className="mt-5 text-xs text-zinc-500 dark:text-zinc-400">
              <summary className="cursor-pointer select-none">{t('Technical details')}</summary>
              <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-zinc-50 p-3 font-mono break-words whitespace-pre-wrap dark:bg-zinc-800/60">
                {message}
              </pre>
            </details>
          )}
        </section>
      </div>
    );
  }
}
