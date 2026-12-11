import type { ReactNode } from 'react';
import './DashboardShell.css';

interface DashboardShellProps {
  readonly ordersColumn: ReactNode;
  readonly map: ReactNode;
}

/**
 * Approved v2 dashboard layout (RTL):
 *   Right: 372px order list rail
 *   Left:  Flat north-up live map with bottom floating tray overlay
 */
export function DashboardShell({ ordersColumn, map }: DashboardShellProps) {
  return (
    <main className="dash-shell" data-testid="dashboard-shell">
      <aside className="dash-shell__rail" aria-label="قائمة الطلبات">
        {ordersColumn}
      </aside>
      <div className="dash-shell__map">{map}</div>
    </main>
  );
}
