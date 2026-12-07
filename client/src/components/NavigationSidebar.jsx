import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ROUTES } from '../routes';
import { Factory, CreditCard, Receipt, FileText, Settings, Bell, LogOut, ChevronDown, ChevronRight, Network } from './Icons';
import * as paymentsApi from '../api/payments.js';
import IonIcon from './IonIcon';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from './ui/sidebar';

const API_URL = '/api';

const ShieldIcon = (p) => <IonIcon name="shield-checkmark-outline" {...p} />;

const NAV_ITEMS = [
  { label: 'Commodities',  icon: Factory,          route: ROUTES.MAP },
  { label: 'Transactions', icon: CreditCard,       route: ROUTES.TRANSACTIONS },
  { label: 'Payments',     icon: Receipt,          route: ROUTES.PAYMENTS },
  { label: 'Reports',      icon: FileText,         route: ROUTES.REPORTS },
  { label: 'Statements',   icon: FileText,         route: ROUTES.STATEMENTS },
];

// Team-only pages (admins and staff).
const TEAM_NAV_ITEMS = [
  { label: 'Farmer Networks', icon: Network,     route: ROUTES.NETWORKS },
];

const ADMIN_NAV_ITEMS = [
  { label: 'Users',        icon: ShieldIcon,       route: ROUTES.USERS },
];

export default function NavigationSidebar({ onNavigate, user, onLogout, onOpenAccount }) {
  const location = useLocation();
  const { open, toggleSidebar } = useSidebar();
  const [pendingPayments, setPendingPayments] = useState(0);

  useEffect(() => {
    paymentsApi.listPayments({ status: 'pending', limit: 100 })
      .then(data => {
        if (Array.isArray(data)) setPendingPayments(data.length);
      })
    fetch(`${API_URL}/payments?status=pending&limit=100`)
      .then(r => r.json())
      .then(data => { if (Array.isArray(data)) setPendingPayments(data.length); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    localStorage.setItem('nav-collapsed', String(!open));
  }, [open]);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        {open ? (
          <div style={{ display: 'flex', alignItems: 'center', padding: '16px 16px 12px' }}>
            <img
              src="/assets/agribridge-logo-white.svg"
              alt="Agribridge"
              style={{ height: 30, width: 'auto', marginRight: 'auto', filter: 'brightness(0) saturate(100%) opacity(0.75)' }}
            />
            <button
              onClick={toggleSidebar}
              title="Collapse sidebar"
              style={{
                background: 'none', border: 'none', cursor: 'pointer',
                color: 'rgba(20,30,20,0.35)', padding: 4, borderRadius: 6,
                display: 'flex', alignItems: 'center', transition: 'color 0.15s',
              }}
              onMouseEnter={e => e.currentTarget.style.color = 'rgba(20,30,20,0.75)'}
              onMouseLeave={e => e.currentTarget.style.color = 'rgba(20,30,20,0.35)'}
            >
              <ChevronDown style={{ width: 13, height: 13, transform: 'rotate(90deg)' }} />
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '20px 0 12px', gap: 12 }}>
            <img src="/assets/agribridge-icon.svg" alt="Agribridge" style={{ width: 32, height: 32 }} />
            <button
              onClick={toggleSidebar}
              title="Expand sidebar"
              style={{
                background: 'none', border: 'none', cursor: 'pointer',
                color: 'rgba(20,30,20,0.35)', padding: 4, borderRadius: 6,
                display: 'flex', alignItems: 'center', transition: 'color 0.15s',
              }}
              onMouseEnter={e => e.currentTarget.style.color = 'rgba(20,30,20,0.75)'}
              onMouseLeave={e => e.currentTarget.style.color = 'rgba(20,30,20,0.35)'}
            >
              <ChevronRight style={{ width: 13, height: 13 }} />
            </button>
          </div>
        )}
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV_ITEMS.map((item) => (
                <SidebarMenuItem key={item.label}>
                  <SidebarMenuButton
                    isActive={location.pathname === item.route}
                    onClick={() => onNavigate(item.route)}
                    tooltip={item.label}
                  >
                    <item.icon className="h-4 w-4" />
                    <span>{item.label}</span>
                    {item.route === ROUTES.PAYMENTS && pendingPayments > 0 && (
                      <SidebarMenuBadge>
                        {pendingPayments <= 99 ? pendingPayments : '99+'}
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
              {[
                ...(user?.role === 'admin' || user?.role === 'staff' ? TEAM_NAV_ITEMS : []),
                ...(user?.role === 'admin' ? ADMIN_NAV_ITEMS : []),
              ].map((item) => (
                <SidebarMenuItem key={item.label}>
                  <SidebarMenuButton
                    isActive={location.pathname === item.route}
                    onClick={() => onNavigate(item.route)}
                    tooltip={item.label}
                  >
                    <item.icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          {[
            { label: 'Notifications', icon: Bell, badge: 3 },
          ].map((item) => (
            <SidebarMenuItem key={item.label}>
              <SidebarMenuButton tooltip={item.label}>
                <item.icon className="h-4 w-4" />
                <span>{item.label}</span>
                <SidebarMenuBadge>{item.badge}</SidebarMenuBadge>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Settings" disabled style={{ opacity: 0.45, cursor: 'default' }}>
              <Settings className="h-4 w-4" />
              <span>Settings</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>

        <button
          onClick={onOpenAccount}
          title="Account info"
          style={{
            display: 'flex', alignItems: 'center',
            padding: '10px 12px',
            borderTop: '1px solid rgba(0,0,0,0.08)',
            gap: 10, width: '100%',
            background: 'none', border: 'none', cursor: 'pointer',
            textAlign: 'left', borderRadius: 0,
            transition: 'background 0.15s ease',
          }}
          onMouseEnter={e => e.currentTarget.style.background = 'rgba(0,0,0,0.04)'}
          onMouseLeave={e => e.currentTarget.style.background = 'none'}
        >
          <div style={{
            width: 28, height: 28, borderRadius: 8,
            background: '#1f8a3e', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: '#fff', fontSize: 11, fontWeight: 600,
          }}>
            {user?.name?.charAt(0)?.toUpperCase() ?? 'A'}
          </div>
          {open && (
            <>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#0c2211', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user?.name ?? 'Admin'}
                </div>
                <div style={{ fontSize: 10, color: 'rgba(20,30,20,0.5)', lineHeight: 1.3, textTransform: 'capitalize' }}>
                  {user?.role ?? 'admin'}
                </div>
              </div>
              <LogOut
                className="h-4 w-4"
                style={{ color: 'rgba(20,30,20,0.35)', flexShrink: 0 }}
                onClick={e => { e.stopPropagation(); onLogout(); }}
                title="Log out"
              />
            </>
          )}
        </button>
      </SidebarFooter>
    </Sidebar>
  );
}
