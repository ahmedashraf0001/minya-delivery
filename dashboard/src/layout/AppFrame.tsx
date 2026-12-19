import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CouriersPage } from '../features/sections/CouriersPage';
import { DayCountPage } from '../features/sections/DayCountPage';
import { NumbersPage } from '../features/sections/NumbersPage';
import { OrdersPage } from '../features/sections/OrdersPage';
import type { SectionsApi } from '../features/sections/sectionsApi';
import { useSection } from '../features/sections/sectionRoute';
import { ShopsPage } from '../features/sections/ShopsPage';
import { LiveDashboard } from '../features/live/LiveDashboard';
import type { ServerApi } from '../features/live/serverApi';
import { NavRail } from './NavRail';
import '../features/sections/sections.css';
import './AppFrame.css';

interface AppFrameProps {
  readonly api: ServerApi;
  readonly sections: SectionsApi;
  readonly apiUrl: string;
  readonly onSignOut: () => void;
}

/**
 * The nav rail and the six sections. The live page stays mounted while another section is shown
 * (hidden, not removed) so its realtime connection and map keep running.
 */
export function AppFrame({ api, sections, apiUrl, onSignOut }: AppFrameProps) {
  const section = useSection();
  const [waiting, setWaiting] = useState(0);
  // Only the counts are wanted here: the shorter list of this week's shops carries them too.
  const shopCounts = useQuery({
    queryKey: ['shops', 'badge'],
    queryFn: ({ signal }) => sections.getShops('new', '', signal),
    refetchInterval: 5 * 60_000,
    select: (d) => d.counts.unconfirmed,
  });
  const onLive = section === 'live';

  return (
    <div className="frame">
      <NavRail current={section} badges={{ live: waiting, shops: shopCounts.data ?? 0 }} />
      <div className="frame__body">
        <div
          className={onLive ? 'frame__live' : 'frame__live frame__live--away'}
          aria-hidden={!onLive}
          inert={!onLive}
          data-testid="live-section"
        >
          <LiveDashboard api={api} apiUrl={apiUrl} onSignOut={onSignOut} active={onLive} onWaitingChange={setWaiting} />
        </div>
        {onLive ? null : (
          <main className="frame__page" data-testid={`section-${section}`}>
            {section === 'orders' ? <OrdersPage api={sections} /> : null}
            {section === 'couriers' ? <CouriersPage api={sections} /> : null}
            {section === 'shops' ? <ShopsPage api={sections} /> : null}
            {section === 'numbers' ? <NumbersPage api={sections} /> : null}
            {section === 'count' ? <DayCountPage api={sections} /> : null}
          </main>
        )}
      </div>
    </div>
  );
}
