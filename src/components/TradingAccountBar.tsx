import { translate, useLocale } from '../lib/localization';
import { Bot, MonitorDown } from 'lucide-react';
import AppSelect from './AppSelect';
import { useFiatCurrency, type DisplayCurrency } from '../hooks/useFiatCurrency';

interface Props {
  balancesReady?: boolean;
  marginReady?: boolean;
  balance: number;
  pnl: number;
  usedMargin: number;
  availableMargin: number;
  onDeposit: () => void;
  onRobot: () => void;
  robotActive?: boolean;
}
export default function TradingAccountBar({ balancesReady = true, marginReady = true, balance, pnl, usedMargin, availableMargin, onDeposit, onRobot, robotActive }: Props) {
  useLocale();
  const { code, setCurrency, formatFiat } = useFiatCurrency();
  const metrics = [
    ['Balance', balancesReady ? formatFiat(balance) : '--'], ['Profit/Loss', marginReady ? formatFiat(pnl) : '--'],
    ['Equity', balancesReady && marginReady ? formatFiat(balance + pnl) : '--'], ['Free margin', marginReady ? formatFiat(availableMargin) : '--'],
    ['Used margin', marginReady ? formatFiat(usedMargin) : '--'], ['Margin Level', marginReady && balancesReady && usedMargin > 0 ? `${((balance + pnl) / usedMargin * 100).toFixed(2)}%` : '—'],
  ];
  return <section className="trading-account-bar" aria-label={translate("Trading account summary")}>
    <AppSelect aria-label={translate("Trading account display currency")} value={code} onChange={event => setCurrency(event.target.value as DisplayCurrency)} className="ref-account-select">
      <option value="EUR">{translate("EUR Account · Live")}</option><option value="USD">{translate("USD Account · Live")}</option>
    </AppSelect>
    <dl className="trading-account-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{translate(label)}</dt><dd className={label === 'Free margin' || label === 'Margin Level' ? 'ref-positive' : ''}>{translate(value)}</dd></div>)}</dl>
    <div className="trading-account-actions"><button type="button" className="ref-button ref-button-dark" onClick={onRobot}><Bot size={18} />{translate("AI Trading ")}<span className="ref-live-badge">{translate(robotActive ? 'Active' : 'Inactive')}</span></button><button type="button" className="ref-button ref-button-primary" disabled={!balancesReady} onClick={onDeposit}><MonitorDown size={17} />{translate("Deposit")}</button></div>
  </section>;
}
