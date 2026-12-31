'use client';

import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import styles from './function-dock.module.css';

type DockItem = { id: string; href: string; label: string; icon: LucideIcon };

export function FunctionDock({ items, current }: { items: DockItem[]; current: string }) {
  const track = useRef<HTMLUListElement>(null);
  const trackId = useId();
  const [edges, setEdges] = useState({ previous: false, next: false });

  useEffect(() => {
    const list = track.current;
    if (!list) return;

    const updateEdges = () => {
      const previous = list.scrollLeft > 1;
      const next = list.scrollWidth - list.clientWidth - list.scrollLeft > 1;
      setEdges(edges => edges.previous === previous && edges.next === next ? edges : { previous, next });
    };

    const active = list.querySelector<HTMLElement>('[aria-current="page"]');
    if (active && (active.offsetLeft < list.scrollLeft || active.offsetLeft + active.offsetWidth > list.scrollLeft + list.clientWidth)) {
      list.scrollLeft = active.offsetLeft - (list.clientWidth - active.offsetWidth) / 2;
    }
    updateEdges();
    const resize = new ResizeObserver(updateEdges);
    resize.observe(list);
    list.addEventListener('scroll', updateEdges, { passive: true });
    return () => {
      resize.disconnect();
      list.removeEventListener('scroll', updateEdges);
    };
  }, [current, items]);

  function scrollByPage(direction: -1 | 1) {
    const list = track.current;
    if (!list || !(direction < 0 ? edges.previous : edges.next)) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.scrollBy({ left: direction * list.clientWidth * .82, behavior: reducedMotion ? 'auto' : 'smooth' });
  }

  return <nav className={styles.dock} data-function-dock aria-label="Scorciatoie">
    <button type="button" className={styles.arrow} aria-label="Mostra scorciatoie precedenti" aria-controls={trackId}
      aria-disabled={!edges.previous} onClick={() => scrollByPage(-1)}>
      <ChevronLeft size={18} aria-hidden="true"/>
    </button>
    <ul id={trackId} ref={track} className={styles.track}>
      {items.map(({ id, label, href, icon: Icon }) => <li key={id}>
        <Link href={href} prefetch={false} className={styles.link} data-section={id} aria-current={current === id ? 'page' : undefined}>
          <span className={styles.shortcut}>
            <span className={styles.tile}><Icon size={18} aria-hidden="true"/></span>
            <span className={styles.label}>{label}</span>
          </span>
        </Link>
      </li>)}
    </ul>
    <button type="button" className={styles.arrow} aria-label="Mostra altre scorciatoie" aria-controls={trackId}
      aria-disabled={!edges.next} onClick={() => scrollByPage(1)}>
      <ChevronRight size={18} aria-hidden="true"/>
    </button>
  </nav>;
}
