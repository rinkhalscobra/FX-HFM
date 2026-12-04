import { translate, useLocale } from '../lib/localization';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Line } from 'react-chartjs-2';
import { Camera, Expand, RotateCcw, TrendingUp } from 'lucide-react';
import AppSelect from './AppSelect';
import { useAppearance } from '../hooks/useAppearance';
import { getChartLabelColor } from '../utils/chartTheme';
import {
  Chart as ChartJS, CategoryScale, LinearScale, PointElement,
  LineElement, Filler, Tooltip, type ChartOptions
} from 'chart.js';
import { getCfdInstrument } from '../constants/tradingPairs';
import { useMarketData } from '../contexts/MarketDataContext';
import { useBybitData } from '../contexts/BybitDataContext';
import { supabase } from '../lib/supabaseClient';
import { TWELVE_DATA_PAUSED } from '../config/marketData';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip);

type Candle = { candle_time: string; open: number; high: number; low: number; close: number; volume: number };
const historyCache = new Map<string, Candle[]>();

export default function CfdTwelveDataChart({ selectedPair, market = 'cfd' }: { selectedPair: string; market?: 'cfd' | 'crypto' }) {
  const locale = useLocale();
  const { appearance } = useAppearance();
  const [timeframe, setTimeframe] = useState('1');
  const [showAverage, setShowAverage] = useState(false);
  const chartRef = useRef<HTMLDivElement>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const { getMarketDataBySymbol } = useMarketData();
  const { getCryptoDataBySymbol } = useBybitData();
  const quote = market === 'crypto' ? getCryptoDataBySymbol(selectedPair) : getMarketDataBySymbol(selectedPair);
  const instrument = getCfdInstrument(selectedPair);

  useEffect(() => {
    let active = true;
    const cacheKey = `${market}:${selectedPair}`;
    const cached = historyCache.get(cacheKey);
    setCandles(cached || []);
    setLoading(!cached);
    const load = async () => {
      const { data, error } = await supabase.from(market === 'crypto' ? 'crypto_market_candles' : 'cfd_market_candles')
        .select('candle_time,open,high,low,close,volume')
        .eq('symbol', selectedPair)
        .order('candle_time', { ascending: false })
        .limit(180);
      if (!active) return;
      if (!error && data) {
        const next = data.reverse().map(row => ({
          candle_time: row.candle_time,
          open: Number(row.open), high: Number(row.high), low: Number(row.low),
          close: Number(row.close), volume: Number(row.volume)
        }));
        if (next.length) {
          historyCache.set(cacheKey, next);
          setCandles(next);
        }
      }
      setLoading(false);
    };
    void load();
    if (TWELVE_DATA_PAUSED) return () => { active = false; };
    const onHistoryUpdated = (event: Event) => {
      if (market === 'crypto' && (event as CustomEvent<{ symbol: string }>).detail?.symbol === selectedPair) {
        void load();
      }
    };
    window.addEventListener('twelve-crypto-history-updated', onHistoryUpdated);
    const timer = window.setInterval(() => void load(), 20_000);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('twelve-crypto-history-updated', onHistoryUpdated); };
  }, [selectedPair, market]);

  const points = useMemo(() => {
    const values = candles.map(candle => ({ time: candle.candle_time, price: candle.close }));
    if (quote?.price && quote.timestamp &&
      (!values.length || Date.parse(quote.timestamp) > Date.parse(values[values.length - 1].time))) {
      values.push({ time: quote.timestamp, price: quote.price });
    }
    if (timeframe === '1') return values;
    const buckets = new Map<number, { time: string; price: number }>();
    values.forEach(point => { const bucket = Math.floor(Date.parse(point.time) / (Number(timeframe) * 60000)); buckets.set(bucket, point); });
    return [...buckets.values()];
  }, [candles, quote, timeframe]);
  const pricePrecision = market === 'crypto' ? (Number(quote?.price || 0) < 1 ? 8 : 2)
    : instrument?.type === 'forex' ? 5 : 2;
  const last = points[points.length - 1]?.price || quote?.price || 0;
  const first = points[0]?.price || last;
  const rising = last >= first;
  const color = appearance === 'light' ? '#536dfe' : rising ? '#34d399' : '#fb7185';
  const chartData = useMemo(() => ({
    labels: points.map(point => new Date(point.time).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })),
    datasets: [{
      label: selectedPair,
      data: points.map(point => point.price),
      borderColor: color,
      backgroundColor: appearance === 'light' ? 'transparent' : rising ? 'rgba(52,211,153,0.09)' : 'rgba(251,113,133,0.09)',
      borderWidth: 1.7,
      pointRadius: 0,
      pointHoverRadius: 4,
      pointHoverBackgroundColor: color,
      fill: appearance !== 'light',
      tension: 0.12,
    }, ...(showAverage ? [{ label: 'Moving average (20)', data: points.map((_, index) => index < 19 ? null : points.slice(index - 19, index + 1).reduce((sum, point) => sum + point.price, 0) / 20), borderColor: '#d49b4e', backgroundColor: 'transparent', borderWidth: 1, pointRadius: 0, fill: false, tension: 0.12 }] : [])]
  }), [points, selectedPair, color, rising, appearance, showAverage, locale]);
  const options: ChartOptions<'line'> = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { intersect: false, mode: 'index' },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        backgroundColor: appearance === 'light' ? '#fff' : '#1b2028',
        borderColor: appearance === 'light' ? '#d6dcec' : '#3b4250',
        titleColor: appearance === 'light' ? '#071326' : '#fff',
        bodyColor: appearance === 'light' ? '#34496a' : '#fff',
        borderWidth: 1,
        callbacks: { label: context => `${selectedPair}  ${Number(context.parsed.y).toFixed(pricePrecision)}` }
      }
    },
    scales: {
      x: {
        grid: { color: appearance === 'light' ? '#e0e5f0' : '#1e2630' },
        border: { color: appearance === 'light' ? '#d6dcec' : '#2a313c' },
        ticks: { color: getChartLabelColor, maxTicksLimit: 8, maxRotation: 0, font: { size: 10 } }
      },
      y: {
        position: 'right',
        grid: { color: appearance === 'light' ? '#e0e5f0' : '#1e2630' },
        border: { color: appearance === 'light' ? '#d6dcec' : '#2a313c' },
        ticks: { color: getChartLabelColor, font: { size: 10 }, callback: value => Number(value).toFixed(pricePrecision) }
      }
    }
  }), [selectedPair, pricePrecision, appearance]);

  return (
    <div ref={chartRef} className="workspace-chart flex h-full min-h-[280px] flex-col">
      <div className="workspace-chart-toolbar">
        <div><TrendingUp size={16} /><AppSelect aria-label={translate("Chart timeframe")} value={timeframe} onChange={event => setTimeframe(event.target.value)} className="ref-select"><option value="1">1m</option><option value="5">5m</option><option value="15">15m</option><option value="60">1h</option></AppSelect><button type="button" aria-pressed={showAverage} onClick={() => setShowAverage(value => !value)}>{translate("Indicators ")}{translate(showAverage ? ' - MA20' : '')}</button><button type="button" aria-label={translate("Reset chart")} title={translate("Reset chart")} onClick={() => { setTimeframe('1'); setShowAverage(false); }}><RotateCcw size={14} /></button><span className="workspace-chart-reference">{market === 'crypto' ? translate('Crypto / USDT reference') : instrument?.name || selectedPair}</span></div>
        <div><span className="tabular-nums">{last > 0 ? last.toFixed(pricePrecision) : '--'}</span><button type="button" aria-label={translate("Fullscreen chart")} title={translate("Fullscreen chart")} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen?.(); else void chartRef.current?.requestFullscreen?.(); }}><Expand size={16} /></button><button type="button" aria-label={translate("Save chart image")} title={translate("Save chart image")} onClick={() => { const canvas = chartRef.current?.querySelector('canvas'); if (!canvas) return; const link = document.createElement('a'); link.download = `${selectedPair.replace('/', '-')}-chart.png`; link.href = canvas.toDataURL('image/png'); link.click(); }} disabled={points.length < 2}><Camera size={16} /></button></div>
      </div>
      <div className="relative min-h-0 flex-1 px-2 pb-2 pt-3">
        {points.length > 1 ? <Line data={chartData} options={options} /> : (
          <div className="flex h-full items-center justify-center px-4">
            {quote?.price ? <div className="w-full max-w-md rounded-xl border border-white/[0.08] bg-white/[0.025] p-5 text-slate-300">
              <div className="text-[11px] uppercase tracking-widest text-slate-500">{translate("Market reference quote")}</div>
              <div className="mt-2 font-mono text-3xl font-semibold text-white">{quote.price.toFixed(pricePrecision)}</div>
              <div className="mt-4 grid grid-cols-2 gap-4 border-t border-white/[0.08] pt-4 text-xs">
                <div><span className="text-slate-500">{translate("24h high")}</span><div className="mt-1 font-mono">{(quote.high_price_24h || 0) > 0 ? Number(quote.high_price_24h).toFixed(pricePrecision) : '--'}</div></div>
                <div><span className="text-slate-500">{translate("24h low")}</span><div className="mt-1 font-mono">{(quote.low_price_24h || 0) > 0 ? Number(quote.low_price_24h).toFixed(pricePrecision) : '--'}</div></div>
              </div>
              <div className="mt-4 text-xs text-slate-500">{translate(loading ? 'Loading chart history…' : 'Chart history will appear when the market feed returns it.')}</div>
            </div> : <div className="text-sm text-slate-500">{translate(loading ? 'Loading market data…' : 'Market data unavailable')}</div>}
          </div>
        )}
      </div>
      <div className="workspace-chart-footer"><span>{selectedPair} / {translate(timeframe)}m</span><span>{TWELVE_DATA_PAUSED ? translate('Market data paused') : translate("Twelve Data / ")}{' '}{quote?.timestamp ? new Date(quote.timestamp).toLocaleTimeString(locale, { timeZone: 'UTC' }) : '--'} {translate(" (UTC)")}</span></div>
    </div>
  );
}
