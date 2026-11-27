'use client';

import { useEffect, useState } from 'react';
import { romeDate } from '@/lib/domain';
import { romeTime } from '@/lib/vehicle-periods';

export function useRomeMinute(initialToday: string, initialTime = '00:00') {
  const [clock, setClock] = useState({ today: initialToday, time: initialTime });
  useEffect(() => {
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      const now = new Date();
      const today = romeDate(now);
      const time = romeTime(now);
      setClock(current => current.today === today && current.time === time ? current : { today, time });
      timer = window.setTimeout(update, 60_000 - (now.getTime() % 60_000));
    }
    update();
    document.addEventListener('visibilitychange', update);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return clock;
}
