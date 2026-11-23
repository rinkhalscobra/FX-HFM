import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, Repeat2, CandlestickChart, Bot, Wallet, UserRound, LogOut, Menu, X, ChevronDown, ChevronLeft, ChevronRight, BarChart3 as ChartNoAxesColumn, Layers3, ShieldCheck, Gift, History, Mail, Download, Bell, Globe2, Sun, Moon, MessageSquare } from 'lucide-react';
import type { TradingMode } from '../App';
import type { MarketData } from '../hooks/useDatabase';
import type { User as UserType } from '@supabase/supabase-js';
import { useFiatCurrency, type DisplayCurrency } from '../hooks/useFiatCurrency';
import { useAppearance } from '../hooks/useAppearance';
import AppSelect from './AppSelect';

export interface HeaderProps {
  balancesReady?: boolean;
  onWalletAction?: (action: 'overview' | 'deposit' | 'withdraw' | 'transactions') => void;
  pendingTransactions?: number;
  tradingMode: TradingMode;
  setTradingMode: (mode: TradingMode) => void;
  selectedPair: string;
  setSelectedPair: (pair: string) => void;
  currentPrice: number;
  marketData?: MarketData;
  usdtBalance: number;
  usdBalance: number;
  btcBalance: number;
  totalPortfolioValue: number;
  user: UserType;
  signOut: () => void;
  marketDataList: MarketData[];
  isAdmin: boolean;
  crmRole: 'client' | 'workflow_manager' | 'desk_manager' | 'agent' | 'retention_manager' | 'retention' | 'admin';
}


export default function Header({ balancesReady = true, tradingMode, setTradingMode, user, signOut, isAdmin, crmRole, totalPortfolioValue, onWalletAction, pendingTransactions = 0 }: HeaderProps) {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { code, setCurrency, formatFiat } = useFiatCurrency();
  const { appearance, setAppearance } = useAppearance();
  const [expanded, setExpanded] = useState(() => { try { return localStorage.getItem('atlas:sidebar-expanded') === 'true'; } catch { return false; } });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menu, setMenu] = useState<'account' | 'notifications' | null>(null);
  const menusRef = useRef<HTMLDivElement>(null);
  const name = user.user_metadata?.first_name || user.user_metadata?.full_name?.split(' ')[0] || user.email?.split('@')[0] || 'Client';
  const items = [
    { key: 'home', label: 'Dashboard', icon: LayoutDashboard, color: '#ff647c' },
    { key: 'cfd', label: 'CFD', icon: ChartNoAxesColumn, color: '#a38ad2' },
    { key: 'futures', label: 'Futures', icon: CandlestickChart, color: '#5cd6e3' },
    { key: 'history', label: 'Trade History', icon: History, color: '#8db9e5' },
    { key: 'wallet', label: 'Wallet', icon: Wallet, color: '#8db9e5' },
    { key: 'swap', label: 'Swap', icon: Repeat2, color: '#ecd46d' },
    { key: 'robot', label: 'AI Trading', icon: Bot, color: '#aa87f2' },
    { key: 'staking', label: 'Staking', icon: Layers3, color: '#72dfce' },
    { key: 'wheel', label: 'Spin Wheel', icon: Gift, color: '#f2ce66' },
    { key: 'profile', label: 'Profile', icon: UserRound, color: '#ff6578' },
    { key: 'support', label: 'Support', icon: Mail, color: '#43c6fc' },
  ].map(item => ({ ...item, label: t(`workspace.navigation.${item.key}`, { defaultValue: item.label }) }));
  useEffect(() => {
    document.documentElement.style.setProperty('--workspace-sidebar-width', expanded ? '232px' : '84px');
    try { localStorage.setItem('atlas:sidebar-expanded', String(expanded)); } catch { /* Layout is still usable without storage. */ }
  }, [expanded]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!menusRef.current?.contains(event.target as Node)) setMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setMenu(null); setMobileOpen(false); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [tradingMode]);
  const selectMode = (mode: TradingMode) => { setTradingMode(mode); setMobileOpen(false); setMenu(null); };
  const downloadSummary = () => {
    if (!balancesReady) return;
    const csv = `Account,Currency,Portfolio value,Generated at\n${user.id},${code},${formatFiat(totalPortfolioValue).replace(/,/g, '')},${new Date().toISOString()}\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = 'account-summary.csv'; link.click(); URL.revokeObjectURL(url);
  };
  return <>
    {mobileOpen && <button className="workspace-nav-backdrop" onClick={() => setMobileOpen(false)} aria-label="Close navigation" />}
    <aside className={`workspace-sidebar ${expanded ? 'is-expanded' : ''} ${mobileOpen ? 'is-mobile-open' : ''}`}>
      <button type="button" onClick={() => selectMode('home')} className="workspace-brand" aria-label="Atlas Market dashboard"><img src="/android-chrome-192x192.png" alt="" /><span>Atlas Market</span></button>
      <button type="button" onClick={() => setExpanded(value => !value)} className="workspace-collapse" aria-label={expanded ? 'Collapse menu' : 'Expand menu'} aria-expanded={expanded}>{expanded ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}<span>Collapse menu</span></button>
      <nav aria-label="Main navigation">{items.map(({ key, label, icon: Icon, color }) => <button key={key} type="button" title={!expanded ? label : undefined} onClick={() => selectMode(key as TradingMode)} aria-label={label} aria-current={tradingMode === key ? 'page' : undefined} className={`workspace-nav-item ${tradingMode === key ? 'is-active' : ''}`}><Icon size={21} strokeWidth={1.7} style={{ color }} /><span>{label}</span></button>)}</nav>
      <button type="button" className="workspace-signout" onClick={signOut} title="Sign out" aria-label="Sign out"><LogOut size={20} /><span>Sign out</span></button>
    </aside>
    <header className="workspace-topbar">
      <div className="workspace-page-title"><button type="button" className="workspace-mobile-toggle" onClick={() => setMobileOpen(value => !value)} aria-label={mobileOpen ? 'Close menu' : 'Open menu'}>{mobileOpen ? <X size={20} /> : <Menu size={20} />}</button>{items.find(item => item.key === tradingMode)?.label || 'Workspace'}</div>
      <div className="workspace-tools" ref={menusRef}>
        <button type="button" className="ref-icon-button workspace-download" title="Download account summary" disabled={!balancesReady} aria-label="Download account summary" onClick={downloadSummary}><Download size={19} /></button>
        <div className="workspace-tool-menu"><button type="button" className="ref-icon-button" aria-label="Notifications" aria-expanded={menu === 'notifications'} onClick={() => setMenu(menu === 'notifications' ? null : 'notifications')}><Bell size={21} /><span className="workspace-notification-count">{pendingTransactions}</span></button>{menu === 'notifications' && <div className="ref-dropdown"><h3>Notifications</h3><p>{pendingTransactions ? `${pendingTransactions} pending transaction${pendingTransactions === 1 ? '' : 's'}` : 'No pending transactions'}</p><button type="button" onClick={() => { onWalletAction?.('transactions'); setMenu(null); }}>View transactions</button></div>}</div>
        <div className="workspace-language"><Globe2 size={16} /><AppSelect aria-label="Language" value={i18n.resolvedLanguage?.slice(0, 2) || 'en'} onChange={event => void i18n.changeLanguage(event.target.value)} className="workspace-language-select"><option value="en">EN</option><option value="de">DE</option><option value="fr">FR</option><option value="es">ES</option><option value="it">IT</option></AppSelect></div>
        <button type="button" className="workspace-appearance" title={`Switch to ${appearance === 'light' ? 'dark' : 'light'} mode`} aria-label={`Switch to ${appearance === 'light' ? 'dark' : 'light'} mode`} onClick={() => setAppearance(appearance === 'light' ? 'dark' : 'light')}>{appearance === 'light' ? <Sun size={14} /> : <Moon size={14} />}<span /></button>
        <div className="workspace-tool-menu"><button type="button" className="workspace-user" aria-label="Account menu" aria-expanded={menu === 'account'} onClick={() => setMenu(menu === 'account' ? null : 'account')}><span className="workspace-avatar">{name.charAt(0).toUpperCase()}</span><span className="workspace-user-name">{name}</span><ChevronDown size={12} /></button>{menu === 'account' && <div className="ref-dropdown"><h3>{name}</h3><p className="truncate">{user.email}</p><AppSelect aria-label="Portfolio display currency" value={code} onChange={event => setCurrency(event.target.value as DisplayCurrency)} className="ref-select"><option value="EUR">EUR</option><option value="USD">USD</option></AppSelect><button type="button" onClick={() => selectMode('profile')}><UserRound size={16} />Profile & verification</button><button type="button" onClick={() => selectMode('wallet')}><Wallet size={16} />Wallet</button>{(isAdmin || crmRole !== 'client') && <button type="button" onClick={() => navigate(isAdmin ? '/admin' : '/crm')}><ShieldCheck size={16} />{isAdmin ? 'Administration CRM' : 'CRM workspace'}</button>}<button type="button" onClick={signOut}><LogOut size={16} />Sign out</button></div>}</div>
      </div>
    </header>
    <button type="button" className="workspace-support-fab" aria-label="Open support chat" onClick={() => selectMode('support')}><MessageSquare size={24} /></button>
  </>;
}
