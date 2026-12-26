import './KnowledgePanel.css';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { request } from '../shared/api/client';
import { getCurrentUserId } from '../shared/api/base';
import { useOptionalCurrentUser } from '../shared/identity/CurrentUserProvider';

export interface Choice {
  id: string;
  kind: string;
  label: string;
  edges?: string[];
}
export interface Pin {
  id: string;
}
export const post = <T,>(path: string, body: unknown) =>
  request<T>('/knowledge/' + path, { method: 'POST', body: JSON.stringify(body), cache: 'no-store' });
export const values = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>;
};
export function Select({
  name,
  label,
  items,
  optional = false,
  onChange,
}: {
  name: string;
  label: string;
  items: Choice[];
  optional?: boolean;
  onChange?: (v: string) => void;
}) {
  return (
    <label>
      {label}
      <select
        aria-label={label}
        name={name}
        required={!optional}
        defaultValue=""
        onChange={(e) => onChange?.(e.target.value)}
      >
        <option value="">{optional ? 'None' : 'Choose…'}</option>
        {items.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label} · {x.id}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Field({
  name,
  label,
  type = 'text',
  initial,
}: {
  name: string;
  label: string;
  type?: string;
  initial?: string;
}) {
  return (
    <label>
      {label}
      <input
        required
        name={name}
        type={type}
        defaultValue={initial}
        step={type === 'number' ? 'any' : type === 'datetime-local' ? '0.001' : undefined}
      />
    </label>
  );
}
export function useOperation() {
  const live = useRef(true),
    locked = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const act = async (work: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  };
  return { act, busy, error, live };
}
function Choices({ children }: { children: (choices: Choice[]) => ReactNode }) {
  const [choices, setChoices] = useState<Choice[]>(),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    request<Choice[]>('/knowledge/options', { signal: abort.signal, cache: 'no-store' })
      .then((x) => {
        if (!abort.signal.aborted) setChoices(x);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [attempt]);
  if (error)
    return (
      <p role="alert">
        {error}{' '}
        <button
          onClick={() => {
            setError('');
            setAttempt(attempt + 1);
          }}
        >
          Retry
        </button>
      </p>
    );
  return choices ? <>{children(choices)}</> : <p role="status">Loading knowledge records…</p>;
}
export function KnowledgeDisclosure({
  title,
  children,
  shortcut,
}: {
  title: string;
  children: ReactNode;
  shortcut?: (show: () => void) => ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const identity = useOptionalCurrentUser()?.currentUserId ?? getCurrentUserId();
  const [open, setOpen] = useState(false),
    [focused, setFocused] = useState(true);
  useEffect(() => {
    const off = () => setFocused(false),
      on = () => setFocused(true);
    window.addEventListener('blur', off);
    window.addEventListener('focus', on);
    return () => {
      window.removeEventListener('blur', off);
      window.removeEventListener('focus', on);
    };
  }, []);
  return (
    <>
      {!open &&
        shortcut?.(() => {
          if (details.current) details.current.open = true;
        })}
      <details ref={details} className="knowledge-disclosure" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{title}</summary>
        {open && focused && <div key={identity ?? ''}>{children}</div>}
      </details>
    </>
  );
}

export function KnowledgePanel({
  title,
  children,
}: {
  title: string;
  children: (choices: Choice[]) => ReactNode;
}) {
  return (
    <KnowledgeDisclosure title={title}>
      <Choices>{children}</Choices>
    </KnowledgeDisclosure>
  );
}
