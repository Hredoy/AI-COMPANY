import { useEffect, useState } from 'react';
import type { OfficeLayout, RosterItem } from '@aico/shared-types';
import { apiGet, ApiError } from '../api/client';

export interface OfficeData { layout: OfficeLayout | null; roster: RosterItem[] | null; error: string | null }

export function useOfficeData(): OfficeData {
  const [state, setState] = useState<OfficeData>({ layout: null, roster: null, error: null });
  useEffect(() => {
    let live = true;
    Promise.all([apiGet<{ data: { rooms: OfficeLayout['rooms'] } }>('/office/layout'), apiGet<{ data: RosterItem[] }>('/office/roster')])
      .then(([l, r]) => live && setState({ layout: l.data, roster: r.data, error: null }))
      .catch((e: ApiError) => live && setState({ layout: null, roster: null, error: e.message }));
    return () => { live = false; };
  }, []);
  return state;
}
