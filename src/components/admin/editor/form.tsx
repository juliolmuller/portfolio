'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  type FormEvent,
  type ReactNode,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { deleteDocumentAction, saveDocumentAction } from '@/lib/admin/actions';
import { fieldId, getIn, setIn } from '@/lib/admin/path';
import { type EditorSaveOutcome } from '@/lib/admin/skill-save';
import { getSessionStatus, renewSession } from '@/lib/auth/actions';
import { type FieldErrors } from '@/lib/content/admin/normalize';
import { type Reference } from '@/lib/content/admin/types';
import { type DocumentType } from '@/lib/content/schema';
import { toast } from '@/stores/toast-store';

import { idToSegment } from '../areas';
import { inputClass } from './styles';

type Values = Record<string, unknown>;

export const SESSION_EXPIRED =
  'Your session expired. Sign in again in another tab, then retry. Your edits are kept here.';

/**
 * Renewing on a timer keeps long edits from outliving the 30 min idle limit.
 */
const KEEP_ALIVE_MS = 10 * 60_000;

export interface FormApi {
  disabled: boolean;
  error: (path: string) => string | undefined;
  get: (path: string) => unknown;
  set: (path: string, value: unknown) => void;
  values: Values;
}

const noSubscription = () => (): void => {};

const FormContext = createContext<FormApi | null>(null);

export function useForm(): FormApi {
  const api = use(FormContext);

  if (!api) throw new Error('Fields must be inside a DocumentEditor');

  return api;
}

interface DocumentEditorProps {
  /**
   * The list this editor belongs to (also where deleting returns).
   */
  basePath: string;
  children: ReactNode;
  /**
   * Text the owner must type to delete the document.
   */
  deleteConfirm?: string | undefined;
  /**
   * `null` creates a new document.
   */
  id: null | string;
  initial: Values;
  /**
   * Replaces the default read-only sentence (e.g. a notice with a link).
   */
  readOnlyNotice?: ReactNode;
  readOnlyReason: null | string;
  rev?: string | undefined;
  singleton?: boolean;
  title: string;
  /**
   * Document type, e.g. `project`.
   */
  type: string;
}

function humanize(path: string): string {
  return path.replace(/\.(\d+)/g, ' #$1').replace(/\./g, ' · ');
}

export function DocumentEditor({
  type,
  id,
  initial,
  rev: initialRev,
  readOnlyReason,
  readOnlyNotice,
  basePath,
  title,
  singleton = false,
  deleteConfirm,
  children,
}: DocumentEditorProps): React.JSX.Element {
  const router = useRouter();
  const [values, setValues] = useState<Values>(initial);
  const [baseline, setBaseline] = useState<Values>(initial);
  const [rev, setRev] = useState(initialRev);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  // A new document created by a save whose links step failed: later saves update it.
  const [savedId, setSavedId] = useState<null | string>(null);
  const currentId = savedId ?? id;
  const summaryRef = useRef<HTMLDivElement>(null);
  // Lets tests (and impatient fingers) know the form is interactive.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );

  const disabled = readOnlyReason !== null || saving;
  const dirty = useMemo(
    () => JSON.stringify(values) !== JSON.stringify(baseline),
    [values, baseline],
  );

  // Leaving with unsaved edits: the browser prompt for reloads and closes, a
  // confirm for in-app links.
  useEffect(() => {
    if (!dirty) return;

    const beforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    const onClick = (event: MouseEvent): void => {
      const link = (event.target as Element).closest?.('a[href]');

      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank') return;

      const url = new URL(link.href);

      if (
        url.origin === window.location.origin
        && url.pathname === window.location.pathname
        && url.search === window.location.search
      ) {
        return;
      }

      if (!window.confirm('Discard unsaved changes?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);

    return (): void => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  // Typing sends no requests, so renew the session while edits are pending.
  useEffect(() => {
    if (!dirty) return;

    const timer = window.setInterval(() => {
      renewSession().catch(() => {});
    }, KEEP_ALIVE_MS);

    return (): void => window.clearInterval(timer);
  }, [dirty]);

  const api = useMemo<FormApi>(
    () => ({
      values,
      get: (path): unknown => getIn(values, path),
      set: (path, value): void => {
        setValues((current) => setIn(current, path, value));
        setErrors((current) => {
          if (!(path in current)) return current;

          const { [path]: _removed, ...rest } = current;

          return rest;
        });
      },
      error: (path): string | undefined => errors[path],
      disabled,
    }),
    [values, errors, disabled],
  );

  async function save(overwrite = false): Promise<void> {
    setSaving(true);

    try {
      const outcome: EditorSaveOutcome = await saveDocumentAction(
        type,
        currentId,
        values,
        overwrite ? undefined : rev,
        baseline['usage'],
      );

      if (outcome.ok) {
        const editUrl = `${basePath}/${idToSegment(type as DocumentType, outcome.id)}`;
        const { linkError } = outcome;

        setRev(outcome.rev);

        if (linkError) {
          // The skill is saved, its links are not: stay dirty and keep the ticks.
          setValues({ ...outcome.doc, usage: values['usage'] });
          setBaseline({ ...outcome.doc, usage: baseline['usage'] });
          setErrors(linkError.fieldErrors);
          setFormErrors([linkError.message]);
          toast('Skill saved; links not saved', 'error');
          requestAnimationFrame(() => summaryRef.current?.focus());

          if (!currentId && !singleton) {
            setSavedId(outcome.id);
            window.history.replaceState(null, '', editUrl);
          }

          return;
        }

        const next =
          'usage' in values
            ? { ...outcome.doc, usage: outcome.usage ?? values['usage'] }
            : outcome.doc;

        setValues(next);
        setBaseline(next);
        setErrors({});
        setFormErrors([]);
        toast('Published · public pages refreshed', 'success');

        if (!currentId && !singleton) router.replace(editUrl);

        return;
      }

      if (outcome.kind === 'invalid') {
        setErrors(outcome.fieldErrors);
        setFormErrors(outcome.formErrors);
        toast('Fix the highlighted fields', 'error');
        requestAnimationFrame(() => summaryRef.current?.focus());
      } else if (outcome.kind === 'conflict') {
        setConflict(true);
      } else if (outcome.kind === 'readonly') {
        toast('This data is read-only', 'error');
      } else if (outcome.kind === 'exists') {
        toast('That item already exists', 'error');
      } else {
        toast('This item no longer exists', 'error');
      }
    } catch {
      // Without a session the action is answered with the 404 page and throws.
      const signedIn =
        !navigator.onLine
        || (await getSessionStatus().then(
          (status) => status.isAdmin,
          () => false,
        ));

      toast(
        signedIn ? 'Could not save. Check your connection and try again.' : SESSION_EXPIRED,
        'error',
      );
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(event: FormEvent): void {
    event.preventDefault();

    if (!disabled && dirty) save();
  }

  const errorEntries = Object.entries(errors);

  return (
    <FormContext value={api}>
      <form onSubmit={onSubmit} noValidate data-hydrated={hydrated} className="mx-auto max-w-4xl">
        <h1 className="text-h2">{title}</h1>
        {readOnlyReason ? (
          <p
            role="status"
            className="mt-4 rounded-md border border-warn/50 p-3 text-small text-warn"
          >
            {readOnlyNotice ?? `${readOnlyReason}. You can look around, but nothing can be saved.`}
          </p>
        ) : null}

        {errorEntries.length > 0 || formErrors.length > 0 ? (
          <div
            ref={summaryRef}
            role="alert"
            tabIndex={-1}
            className="mt-6 rounded-md border border-danger/60 bg-surface-1 p-4 text-small outline-none"
          >
            <p className="font-medium text-danger">
              {errorEntries.length + formErrors.length} problems to fix
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {formErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
              {errorEntries.map(([path, message]) => (
                <li key={path}>
                  <a
                    href={`#${fieldId(path)}`}
                    onClick={(event) => {
                      const target = document.getElementById(fieldId(path));

                      if (target) {
                        event.preventDefault();
                        target.focus();
                        target.scrollIntoView({ block: 'center' });
                      }
                    }}
                    className="underline"
                  >
                    {humanize(path)}
                  </a>
                  : {message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="mt-8 flex flex-col gap-8">{children}</div>

        {currentId && !singleton && deleteConfirm ? (
          <DeleteSection
            type={type}
            id={currentId}
            rev={rev}
            confirmText={deleteConfirm}
            basePath={basePath}
            disabled={readOnlyReason !== null}
          />
        ) : null}

        <div className="sticky bottom-14 z-10 mt-10 flex flex-wrap items-center gap-3 border-t border-line bg-bg-0/95 py-3 backdrop-blur md:bottom-0">
          <Button type="submit" disabled={disabled || !dirty}>
            {saving ? 'Saving…' : 'Save and publish'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!dirty || saving}
            onClick={() => {
              setValues(baseline);
              setErrors({});
              setFormErrors([]);
            }}
          >
            Discard changes
          </Button>
          <span role="status" className="text-small text-text-3">
            {dirty ? 'Unsaved changes' : 'All changes saved'}
          </span>
        </div>
      </form>

      <Dialog
        open={conflict}
        onClose={() => setConflict(false)}
        title="This item changed elsewhere"
        closeLabel="Close"
      >
        <p className="mb-6">
          Someone saved a newer version while you were editing. Reload to see it (your edits here
          are lost), or overwrite it with your version.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => window.location.reload()}>Reload</Button>
          <Button
            variant="secondary"
            onClick={() => {
              setConflict(false);
              save(true);
            }}
          >
            Overwrite
          </Button>
        </div>
      </Dialog>
    </FormContext>
  );
}

function DeleteSection({
  type,
  id,
  rev,
  confirmText,
  basePath,
  disabled,
}: {
  basePath: string;
  confirmText: string;
  disabled: boolean;
  id: string;
  rev: string | undefined;
  type: string;
}): React.JSX.Element {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [references, setReferences] = useState<Reference[]>([]);

  async function remove(): Promise<void> {
    setBusy(true);

    try {
      const outcome = await deleteDocumentAction(type, id, rev);

      if (outcome.ok) {
        toast('Deleted', 'success');
        router.push(basePath);
      } else if (outcome.kind === 'in-use') {
        setReferences(outcome.references);
      } else if (outcome.kind === 'conflict') {
        toast('This item changed elsewhere. Reload before deleting.', 'error');
      } else {
        toast('Could not delete this item', 'error');
      }
    } catch {
      toast('Could not delete. Check your connection.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-12 rounded-md border border-danger/40 p-4">
      <h2 className="text-h3">Delete</h2>
      <p className="mt-1 text-small text-text-3">
        Hiding the item removes it from the site and can be undone. Deleting is permanent.
      </p>
      <Button
        className="mt-4"
        variant="secondary"
        disabled={disabled}
        onClick={() => {
          setTyped('');
          setReferences([]);
          setOpen(true);
        }}
      >
        Delete…
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Delete permanently?"
        closeLabel="Close"
      >
        <p className="mb-4">
          Type <strong className="font-mono text-text-1">{confirmText}</strong> to confirm.
        </p>
        <label className="sr-only" htmlFor="delete-confirm">
          Confirmation text
        </label>
        <input
          id="delete-confirm"
          className={inputClass}
          value={typed}
          autoComplete="off"
          onChange={(event) => setTyped(event.target.value)}
          // The dialog sits inside the editor <form>: Enter would save it.
          onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
        />
        {references.length > 0 ? (
          <div role="alert" className="mt-4 text-small text-danger">
            <p>It is still used by:</p>
            <ul className="mt-1 list-disc pl-5">
              {references.map((ref) => (
                <li key={ref.id}>
                  {ref.label} <span className="text-text-3">({ref.type})</span>
                </li>
              ))}
            </ul>
            <p className="mt-2">Remove those references first, or hide it instead.</p>
          </div>
        ) : null}
        <Button
          className="mt-6"
          disabled={typed !== confirmText || busy}
          onClick={() => {
            remove();
          }}
        >
          {busy ? 'Deleting…' : 'Delete permanently'}
        </Button>
      </Dialog>
    </section>
  );
}
