import { translate, useLocale } from '../lib/localization';
import type { AccountRole } from '../lib/permissions';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, Repeat2, CandlestickChart, Bot, Wallet, UserRound, LogOut, Menu, X, ChevronDown, ChevronLeft, ChevronRight, BarChart3 as ChartNoAxesColumn, Layers3, ShieldCheck, Gift, History, Mail, Download, Bell, Sun, Moon, MessageSquare } from 'lucide-react';
import type { TradingMode } from '../App';
import type { MarketData } from '../hooks/useDatabase';
import type { User as UserType } from '@supabase/supabase-js';
import { useFiatCurrency, type DisplayCurrency } from '../hooks/useFiatCurrency';
import { useAppearance } from '../hooks/useAppearance';
import AppSelect from './AppSelect';
import BrandLogo from './BrandLogo';
import LanguageSwitcher from './LanguageSwitcher';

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
  crmRole: AccountRole;
}


export default function Header({ balancesReady = true, tradingMode, setTradingMode, user, signOut, isAdmin, crmRole, totalPortfolioValue, onWalletAction, pendingTransactions = 0 }: HeaderProps) {
  useLocale();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { code, setCurrency, convertUsdToDisplay } = useFiatCurrency();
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
    const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const csv = [
      ['Account', 'Currency', 'Total Portfolio Value', 'Date'].map(label => csvCell(translate(label))).join(','),
      [user.id, code, convertUsdToDisplay(totalPortfolioValue).toFixed(2), new Date().toISOString()].map(csvCell).join(','),
    ].join('\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = 'account-summary.csv'; link.click(); URL.revokeObjectURL(url);
  };
  return <>
    {mobileOpen && <button className="workspace-nav-backdrop" onClick={() => setMobileOpen(false)} aria-label={translate("Close navigation")} />}
    <aside className={`workspace-sidebar ${expanded ? 'is-expanded' : ''} ${mobileOpen ? 'is-mobile-open' : ''}`}>
      <button type="button" onClick={() => selectMode('home')} className="workspace-brand" aria-label={translate("HFM dashboard")}><BrandLogo cropPadding className="workspace-brand-logo" /></button>
      <button type="button" onClick={() => setExpanded(value => !value)} className="workspace-collapse" aria-label={translate(expanded ? 'Collapse menu' : 'Expand menu')} aria-expanded={expanded}>{expanded ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}<span>{translate("Collapse menu")}</span></button>
      <nav aria-label={translate("Main navigation")}>{items.map(({ key, label, icon: Icon, color }) => <button key={key} type="button" title={translate(!expanded ? label : undefined)} onClick={() => selectMode(key as TradingMode)} aria-label={translate(label)} aria-current={tradingMode === key ? 'page' : undefined} className={`workspace-nav-item ${tradingMode === key ? 'is-active' : ''}`}><Icon size={21} strokeWidth={1.7} style={{ color }} /><span>{translate(label)}</span></button>)}</nav>
      <button type="button" className="workspace-signout" onClick={signOut} title={translate("Sign out")} aria-label={translate("Sign out")}><LogOut size={20} /><span>{translate("Sign out")}</span></button>
    </aside>
    <header className="workspace-topbar">
      <div className="workspace-page-title"><button type="button" className="workspace-mobile-toggle" onClick={() => setMobileOpen(value => !value)} aria-label={translate(mobileOpen ? 'Close menu' : 'Open menu')}>{mobileOpen ? <X size={20} /> : <Menu size={20} />}</button>{translate(items.find(item => item.key === tradingMode)?.label || 'Workspace')}</div>
      <div className="workspace-tools" ref={menusRef}>
        <button type="button" className="ref-icon-button workspace-download" title={translate("Download account summary")} disabled={!balancesReady} aria-label={translate("Download account summary")} onClick={downloadSummary}><Download size={19} /></button>
        <div className="workspace-tool-menu"><button type="button" className="ref-icon-button" aria-label={translate("Notifications")} aria-expanded={menu === 'notifications'} onClick={() => setMenu(menu === 'notifications' ? null : 'notifications')}><Bell size={21} /><span className="workspace-notification-count">{translate(pendingTransactions)}</span></button>{menu === 'notifications' && <div className="ref-dropdown"><h3>{translate("Notifications")}</h3><p>{translate(pendingTransactions ? t('workspace.pendingTransactions', { count: pendingTransactions }) : 'No pending transactions')}</p><button type="button" onClick={() => { onWalletAction?.('transactions'); setMenu(null); }}>{translate("View transactions")}</button></div>}</div>
        <LanguageSwitcher compact />
        <button type="button" className="workspace-appearance" title={translate(appearance === 'light' ? 'Switch to dark mode' : 'Switch to light mode')} aria-label={translate(appearance === 'light' ? 'Switch to dark mode' : 'Switch to light mode')} onClick={() => setAppearance(appearance === 'light' ? 'dark' : 'light')}>{appearance === 'light' ? <Sun size={14} /> : <Moon size={14} />}<span /></button>
        <div className="workspace-tool-menu"><button type="button" className="workspace-user" aria-label={translate("Account menu")} aria-expanded={menu === 'account'} onClick={() => setMenu(menu === 'account' ? null : 'account')}><span className="workspace-avatar">{translate(name.charAt(0).toUpperCase())}</span><span className="workspace-user-name">{name}</span><ChevronDown size={12} /></button>{menu === 'account' && <div className="ref-dropdown"><h3>{name}</h3><p className="truncate">{user.email}</p><AppSelect aria-label={translate("Portfolio display currency")} value={code} onChange={event => setCurrency(event.target.value as DisplayCurrency)} className="ref-select"><option value="EUR">{translate("EUR")}</option><option value="USD">{translate("USD")}</option></AppSelect><button type="button" onClick={() => selectMode('profile')}><UserRound size={16} />{translate("Profile & verification")}</button><button type="button" onClick={() => selectMode('wallet')}><Wallet size={16} />{translate("Wallet")}</button>{(isAdmin || crmRole !== 'client') && <button type="button" onClick={() => navigate(isAdmin ? '/admin' : '/crm')}><ShieldCheck size={16} />{translate(isAdmin ? 'Administration CRM' : 'CRM workspace')}</button>}<button type="button" onClick={signOut}><LogOut size={16} />{translate("Sign out")}</button></div>}</div>
      </div>
    </header>
    <button type="button" className="workspace-support-fab" aria-label={translate("Open support chat")} onClick={() => selectMode('support')}><MessageSquare size={24} /></button>
  </>;
}
