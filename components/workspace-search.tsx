'use client';

import Link from 'next/link';
import { Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { Identity } from '@/lib/domain';
import { rankWorkspaceSearch, workspaceSearchCatalog } from '@/lib/workspace-search';
import styles from './workspace-search.module.css';

export function WorkspaceSearch({ identity, linkTo, trigger, shortcutLabel, onSiteSearch }: {
  identity: Identity;
  linkTo: (href: string, identity: Identity) => string;
  trigger: RefObject<HTMLButtonElement | null>;
  shortcutLabel: string;
  onSiteSearch?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<number>();
  const catalog = useMemo(() => workspaceSearchCatalog(identity), [identity]);
  const matches = useMemo(() => rankWorkspaceSearch(catalog, query), [catalog, query]);
  const optionId = (index: number) => `${id}-option-${index}`;

  useEffect(() => {
    if (!open || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const panel = dialog.current;
    function resize() {
      panel?.style.setProperty('--search-viewport-height', `${viewport.height}px`);
      panel?.style.setProperty('--search-viewport-top', `${viewport.offsetTop}px`);
    }
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
    };
  }, [open]);

  function show() {
    const panel = dialog.current;
    if (!panel || panel.open || document.querySelector('dialog[open]')) return;
    setQuery('');
    setActive(undefined);
    trigger.current?.focus({ preventScroll: true });
    panel.showModal();
    input.current?.focus();
    if (list.current) list.current.scrollTop = 0;
    setOpen(true);
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !matches.length) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      document.getElementById(optionId(active ?? 0))?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = ((active ?? (step === 1 ? -1 : 0)) + step + matches.length) % matches.length;
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
    }
  }

  return <>
    <button ref={trigger} type="button" className="global-search" aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K" onClick={show}>
      <Search size={17} aria-hidden="true"/><span className="search-caption">Cerca funzioni e sezioni</span>
      <kbd aria-hidden="true">{shortcutLabel}</kbd>
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={id + '-title'}
      onClose={() => setOpen(false)} onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k'
          && !event.nativeEvent.isComposing) {
          event.preventDefault();
          input.current?.focus();
        }
      }} onClick={event => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}>
      <div className={styles.panel}>
        <header className={styles.header}>
          <h2 id={id + '-title'}>Cerca funzioni e sezioni</h2>
          <button type="button" className="icon-button" aria-label="Chiudi ricerca" onClick={() => dialog.current?.close()}>
            <X size={20} aria-hidden="true"/>
          </button>
        </header>
        <div className={styles.field}>
          <Search size={18} aria-hidden="true"/>
          <input ref={input} type="text" role="combobox" aria-label="Cerca nel menu" aria-autocomplete="list"
            aria-expanded={open && matches.length > 0} aria-controls={id + '-results'}
            aria-activedescendant={active !== undefined && matches[active] ? optionId(active) : undefined}
            autoComplete="off" maxLength={120} placeholder="Es. Programma, fatture, backup"
            value={query} onChange={event => {
              setQuery(event.target.value);
              setActive(undefined);
              if (list.current) list.current.scrollTop = 0;
            }} onKeyDown={handleKeys}/>
        </div>
        <p className="sr-only" role="status">{matches.length > 0 ? `Risultati disponibili: ${matches.length}` : 'Nessuna funzione trovata'}</p>
        <ul ref={list} id={id + '-results'} className={styles.results} role="listbox" aria-label="Funzioni e sezioni" hidden={!matches.length}>
          {matches.map(({ label, href, icon: Icon, sectionLabel }, index) => <li key={href} role="presentation">
            <Link id={optionId(index)} role="option" aria-selected={active === index} tabIndex={-1}
              className={styles.result} href={linkTo(href, identity)} prefetch={false} onNavigate={event => {
                dialog.current?.close();
                if (href === '/cantieri?cerca=1' && onSiteSearch) {
                  event.preventDefault();
                  onSiteSearch();
                }
              }}>
              <Icon size={18} aria-hidden="true"/>
              <span><strong>{label}</strong>{sectionLabel && <small>{sectionLabel}</small>}</span>
            </Link>
          </li>)}
        </ul>
        {!matches.length && <p className={styles.empty}>Nessuna funzione trovata.</p>}
      </div>
    </dialog>
  </>;
}
