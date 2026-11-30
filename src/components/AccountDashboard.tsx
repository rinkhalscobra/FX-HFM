import { translate, useLocale } from '../lib/localization';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import CaseNumberLabel from './CaseNumberLabel';
import { Line } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip, type ChartOptions } from 'chart.js';
import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3 as ChartNoAxesColumn, CandlestickChart, ChevronLeft, ChevronRight, MonitorDown, MonitorUp, Repeat2, UserRound, Wallet, Sparkles } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import type { TradingMode } from '../App';
import { useFuturesTrading } from '../hooks/useFuturesTrading';
import { useFiatCurrency, type DisplayCurrency } from '../hooks/useFiatCurrency';
import { useAppearance } from '../hooks/useAppearance';
import { getChartLabelColor } from '../utils/chartTheme';
import AppSelect from './AppSelect';
import { supabase } from '../lib/supabaseClient';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip);
interface Props {
  balancesReady?: boolean;
  marginReady?: boolean;
  user: User;
  usdtBalance: number;
  usdBalance: number;
  pnl: number;
  usedMargin: number;
  availableMargin: number;
  tier: string;
  onNavigate: (mode: TradingMode) => void;
  onWalletAction: (action: 'overview' | 'deposit' | 'withdraw' | 'transactions', currency?: DisplayCurrency) => void;
  children?: ReactNode;
}
const dateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export default function AccountDashboard({ balancesReady = true, marginReady = true, user, usdtBalance, usdBalance, pnl, usedMargin, availableMargin, tier, onNavigate, onWalletAction, children }: Props) {
  const locale = useLocale();
  const { code, setCurrency, formatFiat, formatEur, formatUsd, convertUsdToEur, convertUsdToDisplay } = useFiatCurrency();
  const { appearance } = useAppearance();
  const { positionHistory, loadPositionHistory, error, loading } = useFuturesTrading();
  const [clientId, setClientId] = useState<string>(user.user_metadata?.client_id || '');
  const [historyAccountCurrency, setHistoryAccountCurrency] = useState<DisplayCurrency>('EUR');
  useEffect(() => {
    let active = true;
    void supabase.rpc('get_my_client_onboarding').then(({ data, error: accountError }) => {
      if (!active || accountError) return;
      if (data?.profile?.client_id) setClientId(data.profile.client_id);
      const baseCurrency = data?.trade_account?.base_currency;
      if (baseCurrency === 'EUR' || baseCurrency === 'USD') setHistoryAccountCurrency(baseCurrency);
    });
    return () => { active = false; };
  }, [user.id]);
  const [account, setAccount] = useState<DisplayCurrency>('EUR');
  const [interval, setInterval] = useState('daily');
  const [start, setStart] = useState(() => { const date = new Date(); date.setDate(date.getDate() - 30); return dateValue(date); });
  const [end, setEnd] = useState(() => dateValue(new Date()));
  useEffect(() => { void loadPositionHistory(); }, [loadPositionHistory]);
  const name = user.user_metadata?.first_name || user.user_metadata?.full_name?.split(' ')[0] || user.email?.split('@')[0] || 'Client';
  const dateError = start > end;
  const trades = useMemo(() => positionHistory.filter(trade => {
    const day = dateValue(new Date(trade.closeTime));
    return !dateError && account === historyAccountCurrency && day >= start && day <= end;
  }), [positionHistory, account, historyAccountCurrency, start, end, dateError]);
  const winning = trades.filter(trade => trade.pnl > 0).length;
  const losing = trades.filter(trade => trade.pnl < 0).length;
  const profit = trades.reduce((total, trade) => total + trade.pnl, 0);
  const hitRate = trades.length ? Math.round(winning / trades.length * 100) : 0;
  const chartData = useMemo(() => {
    const buckets = new Map<string, number>();
    const day = new Date(`${start}T12:00:00`);
    const last = new Date(`${end}T12:00:00`);
    let count = 0;
    while (day <= last && count++ < 3700) {
      const bucket = new Date(day);
      if (interval === 'weekly') bucket.setDate(bucket.getDate() - (bucket.getDay() + 6) % 7);
      if (interval === 'monthly') bucket.setDate(1);
      buckets.set(dateValue(bucket), 0);
      day.setDate(day.getDate() + 1);
    }
    trades.forEach(trade => {
      const date = new Date(trade.closeTime);
      if (interval === 'weekly') date.setDate(date.getDate() - (date.getDay() + 6) % 7);
      if (interval === 'monthly') date.setDate(1);
      const key = dateValue(date);
      buckets.set(key, (buckets.get(key) || 0) + convertUsdToDisplay(trade.pnl));
    });
    const entries = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b));
    return { labels: entries.map(([day]) => new Date(`${day}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' })), datasets: [{ label: translate("Profit / Loss ({{v1}})", { v1: code }), data: trades.length ? entries.map(([, value]) => value) : entries.map(() => null), borderColor: '#157d88', backgroundColor: 'rgba(21,125,136,0.06)', fill: true, pointRadius: 0, borderWidth: 1.7, tension: 0.15 }] };
  }, [trades, start, end, interval, convertUsdToDisplay, code, locale]);
  const options: ChartOptions<'line'> = { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { color: appearance === 'light' ? '#d8deec' : '#263345' }, ticks: { color: getChartLabelColor, maxTicksLimit: 8, maxRotation: 0, font: { size: 11 } }, border: { display: false } }, y: { grid: { color: appearance === 'light' ? '#d8deec' : '#263345' }, ticks: { color: getChartLabelColor, maxTicksLimit: 6, font: { size: 11 } }, border: { display: false }, ...(trades.length ? {} : { min: 0, max: 1 }) } } };
  const movePeriod = (direction: number) => {
    const from = new Date(`${start}T12:00:00`); const to = new Date(`${end}T12:00:00`);
    const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000) + 1);
    from.setDate(from.getDate() + days * direction); to.setDate(to.getDate() + days * direction);
    setStart(dateValue(from)); setEnd(dateValue(to));
  };
  const quickAccess = [
    { label: 'Web Trader', description: 'Open Web Trader and start trading now', icon: CandlestickChart, color: 'green', action: () => onNavigate('cfd') },
    { label: 'Profile', description: 'View profile information and personal documents', icon: UserRound, color: 'blue', action: () => onNavigate('profile') },
    { label: 'Transactions', description: 'Track all of your transactions in one place', icon: Repeat2, color: 'purple', action: () => onWalletAction('transactions') },
    { label: 'Account Types', description: 'View your trading account details', icon: Wallet, color: 'orange', action: () => onNavigate('profile') },
    { label: 'Positions', description: 'Access an overview of all your positions', icon: ChartNoAxesColumn, color: 'yellow', action: () => onNavigate('futures') },
  ];
  return <div className="account-dashboard">
    <div className="dashboard-welcome"><div><h1>{translate("Welcome, ")}{name}</h1><span className="dashboard-client-id" title={clientId || user.id}>{clientId || `${user.id.slice(0, 16).toUpperCase()}...`}</span><CaseNumberLabel/><span className="dashboard-tier">{translate(tier)}</span></div><div className="dashboard-funding"><button type="button" className="ref-button ref-button-primary" disabled={!balancesReady} onClick={() => onWalletAction('deposit')}><MonitorDown size={18} />{translate("Deposit")}</button><button type="button" className="ref-button ref-button-quiet" disabled={!balancesReady || !marginReady} onClick={() => onWalletAction('withdraw')}><MonitorUp size={18} />{translate("Withdraw")}</button></div></div>
    <section className="dashboard-statistics" aria-label={translate("Trading statistics")}>
      <div className="dashboard-statistics-left">
        <div className="dashboard-filters"><label>{translate("Select account")}<AppSelect aria-label={translate("Statistics account")} className="ref-select" value={account} onChange={event => setAccount(event.target.value as DisplayCurrency)}><option value="EUR">{translate("EUR Account")}</option><option value="USD">{translate("USD Account")}</option></AppSelect></label><div><span className="ref-field-label">{translate("Pick a date")}</span><div className="dashboard-date-range"><input aria-label={translate("Start date")} type="date" value={start} max={end} onChange={event => { if (event.target.value) setStart(event.target.value); }} /><span>–</span><input aria-label={translate("End date")} type="date" value={end} min={start} onChange={event => { if (event.target.value) setEnd(event.target.value); }} /></div></div><label>{translate("Currency")}<AppSelect aria-label={translate("Dashboard currency")} className="ref-select" value={code} onChange={event => setCurrency(event.target.value as DisplayCurrency)}><option value="EUR">{translate("EUR")}</option><option value="USD">{translate("USD")}</option></AppSelect></label></div>
        <span className="dashboard-period">{new Date(`${start}T12:00:00`).toLocaleDateString(locale)} – {new Date(`${end}T12:00:00`).toLocaleDateString(locale)}</span>
        <h2>{translate("Statistics")}</h2>
        {error && <p role="alert" className="ref-negative">{translate("Trade statistics could not be loaded. ")}<button type="button" onClick={() => void loadPositionHistory()}>{translate("Try again")}</button></p>}
        {dateError && <p role="alert" className="ref-negative">{translate("The start date must be before the end date.")}</p>}
        <div className="dashboard-stat-cards"><div className="dashboard-stat-total"><div className="dashboard-hit-rate" style={{ background: `conic-gradient(#177f89 ${hitRate}%, var(--ref-line) 0)` }}><div><strong>{translate(hitRate)}%</strong><span>{translate("Hit rate")}</span></div></div><div className="dashboard-stat-count"><ArrowUpDown size={30} /><strong>{loading ? '…' : trades.length}</strong><span>{translate("Total trades")}</span></div></div><div className="dashboard-stat-card is-winning"><ArrowUp size={32} strokeWidth={1.3} /><strong>{translate(loading ? '…' : winning)}</strong><span>{translate("Winning trades")}</span></div><div className="dashboard-stat-card is-losing"><ArrowDown size={32} strokeWidth={1.3} /><strong>{translate(loading ? '…' : losing)}</strong><span>{translate("Losing trades")}</span></div><div className="dashboard-stat-card is-profit"><ChartNoAxesColumn size={32} strokeWidth={1.3} /><strong>{formatFiat(profit)}</strong><span>{translate("Total Profit")}</span></div></div>
      </div>
      <div className="dashboard-pnl"><div className="dashboard-section-heading"><h2>{translate("Profit & Loss")}</h2><div><button type="button" className="ref-icon-button" aria-label={translate("Previous period")} onClick={() => movePeriod(-1)} disabled={dateError}><ChevronLeft size={16} /></button><button type="button" className="ref-icon-button" aria-label={translate("Next period")} onClick={() => movePeriod(1)} disabled={dateError}><ChevronRight size={16} /></button><AppSelect aria-label={translate("Profit and loss interval")} value={interval} onChange={event => setInterval(event.target.value)} className="ref-select"><option value="daily">{translate("Daily")}</option><option value="weekly">{translate("Weekly")}</option><option value="monthly">{translate("Monthly")}</option></AppSelect></div></div><div className="dashboard-pnl-chart"><Line data={chartData} options={options} />{!trades.length && <p>{translate(loading ? 'Loading trades…' : error ? 'Trade data unavailable' : translate("No closed trades for the {{v1}} account in this period", { v1: account }))}</p>}</div></div>
    </section>
    <div className="dashboard-bottom-grid"><section><div className="dashboard-section-heading"><h2>{translate("Trading Accounts")}</h2><button type="button" className="ref-button ref-button-primary" onClick={() => onWalletAction('overview')}>{translate("Manage accounts")}</button></div><div className="dashboard-account-cards">{(['EUR', 'USD'] as const).map(currency => {
      const balance = !balancesReady ? '--' : currency === 'EUR' ? formatEur(convertUsdToEur(usdtBalance)) : formatUsd(usdBalance);
      const display = (value: number) => !balancesReady || !marginReady ? '--' : currency === 'EUR' ? formatEur(convertUsdToEur(value)) : formatUsd(value);
      return <article key={currency} className="dashboard-account"><div className="dashboard-account-header"><div><button type="button" className="dashboard-account-name" onClick={() => { setCurrency(currency); onWalletAction('overview', currency); }}>{translate(currency)} {translate(" Account")}</button><span className="ref-live-badge">{translate(balancesReady ? 'Live' : 'Not set up')}</span></div><div className="dashboard-account-actions"><button type="button" className="ref-button ref-button-dark" onClick={() => onNavigate('robot')}><Sparkles size={17} />{translate("AI Trading")}</button><button type="button" className="ref-button ref-button-primary" disabled={!balancesReady} onClick={() => onWalletAction('deposit', currency)}><MonitorDown size={17} />{translate("Deposit")}</button><button type="button" className="ref-button ref-button-quiet" disabled={!balancesReady || !marginReady} onClick={() => onWalletAction('withdraw', currency)}><MonitorUp size={17} />{translate("Withdraw")}</button></div></div><strong className="dashboard-account-balance">{translate(balance)}</strong><span className="ref-muted">{translate("Balance")}</span><dl className="dashboard-account-metrics"><div><dd>{translate(currency === 'EUR' ? display(usdtBalance + pnl) : balance)}</dd><dt>{translate("Equity")}</dt></div><div><dd>{translate(currency === 'EUR' ? display(availableMargin) : balance)}</dd><dt>{translate("Free margin")}</dt></div><div><dd>{translate(currency === 'EUR' ? display(pnl) : '—')}</dd><dt>{translate("Profit/Loss")}</dt></div><div><dd>{translate(currency === 'EUR' ? display(usedMargin) : '—')}</dd><dt>{translate("Used margin")}</dt></div><div><dd className="ref-positive">{balancesReady && marginReady && currency === 'EUR' && usedMargin > 0 ? `${((usdtBalance + pnl) / usedMargin * 100).toFixed(2)}%` : '—'}</dd><dt>{translate("Margin Level")}</dt></div></dl></article>;
    })}</div></section><section><div className="dashboard-section-heading"><h2>{translate("Quick Access")}</h2></div><div className="dashboard-quick-access">{quickAccess.map(({ label, description, icon: Icon, color, action }) => <button type="button" key={label} onClick={action}><span className={`dashboard-quick-icon is-${color}`}><Icon size={24} strokeWidth={1.3} /></span><span><strong>{translate(label)}</strong><small>{translate(description)}</small></span></button>)}</div></section></div>
    {children && <details className="dashboard-insights"><summary>{translate("Market overview, activity and portfolio insights")}</summary>{translate(children)}</details>}
  </div>;
}
