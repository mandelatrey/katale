import { LogOut } from './Icons';
import FarmerNetworksView from './FarmerNetworksView';
import { useIsMobile } from '../hooks/use-mobile';

// What a farmer coordinator sees after signing in: only the farmer networks
// they are linked to. No dashboard, transactions, payments or reports.
export default function CoordinatorPortal({ user, onLogout }) {
  const isMobile = useIsMobile();
  const initials = user?.name?.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--surface)' }}>
      <header style={{
        flexShrink: 0, display: 'flex', alignItems: 'center', gap: 12,
        padding: isMobile ? 'calc(env(safe-area-inset-top, 0px) + 10px) 16px 10px' : '10px 24px',
        borderBottom: '1px solid var(--line)', background: 'var(--surface)',
      }}>
        <img src="/assets/agribridge-icon.svg" alt="" width="22" height="22" />
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Agribridge</span>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 28, height: 28, borderRadius: 8, background: 'var(--accent)', color: 'var(--text-on-accent)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600,
          }}>
            {initials}
          </div>
          {!isMobile && (
            <div style={{ lineHeight: 1.3 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>{user?.name}</div>
              <div style={{ fontSize: 12, color: 'var(--text-subtle)' }}>Farmer Coordinator</div>
            </div>
          )}
          <button
            onClick={onLogout}
            title="Log out"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 4,
              padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--surface)',
              fontSize: 12, fontWeight: 400, color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            <LogOut size={13} /> Log out
          </button>
        </div>
      </header>
      <main style={{ flex: 1, minHeight: 0 }}>
        <FarmerNetworksView currentUser={user} isMobile={isMobile} />
      </main>
    </div>
  );
}
