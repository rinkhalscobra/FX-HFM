import { getLocale, translate } from '../lib/localization';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDate } from './dateFormat';

interface ColumnVisibility {
  sl: boolean;
  tp: boolean;
  swap: boolean;
  commission: boolean;
}

interface PositionHistoryRow {
  id: string;
  symbol: string;
  side: 'long' | 'short';
  entry_price: number;
  exit_price: number;
  amount: number;
  leverage: number;
  margin: number;
  pnl: number;
  roi: number;
  open_time: string;
  close_time: string;
  accumulated_swap_cost: number;
  spread_cost: number;
}

type TradeType = 'all' | 'futures' | 'cfd';

function formatDateTime(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '--';
    return d.toLocaleString(getLocale(), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '--';
  }
}

function formatPrice(price: number, symbol: string): string {
  if (symbol.includes('/') && !symbol.includes('JPY')) return price.toFixed(5);
  if (symbol.includes('JPY')) return price.toFixed(3);
  if (price >= 1000) return price.toFixed(2);
  if (price >= 1) return price.toFixed(4);
  return price.toFixed(6);
}

function getCurrencyForSymbol(symbol: string, displayCurrency: 'EUR' | 'USD'): string {
  void symbol;
  return displayCurrency;
}

async function loadBrandLogo(): Promise<string> {
  const response = await fetch('/logo.png');
  if (!response.ok) throw new Error('Unable to load the brand logo');

  const logoBlob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(logoBlob);
  });
}

function addBrandLogo(doc: jsPDF, logo: string, x: number, y: number, height: number) {
  const logoAspectRatio = 1944 / 809;
  doc.addImage(logo, 'PNG', x, y, height * logoAspectRatio, height, 'brand-logo', 'FAST');
}

export async function generateTradePdf(
  filteredHistory: PositionHistoryRow[],
  totalProfit: number,
  tradeType: TradeType,
  dateFrom: string,
  dateTo: string,
  cols: ColumnVisibility,
  displayCurrency: 'EUR' | 'USD' = 'EUR'
) {
  const logo = await loadBrandLogo();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setProperties({
    title: translate('HFM Trade Statement'),
    subject: translate('HFM trading activity statement'),
    author: 'HFM',
    creator: 'HFM',
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  addBrandLogo(doc, logo, margin, 7, 21);

  doc.setFontSize(18);
  doc.setTextColor(30, 30, 30);
  doc.text(translate('TRADE STATEMENT'), pageWidth / 2, 18, { align: 'center' });

  const typeLabel = translate(tradeType === 'all' ? 'All Trades' : tradeType === 'futures' ? 'Futures' : 'CFD');
  const dateRange = dateFrom || dateTo
    ? `${dateFrom ? formatDate(dateFrom) : translate('Start')} \u2013 ${dateTo ? formatDate(dateTo) : translate('Present')}`
    : translate('All Time');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  doc.text(`${typeLabel}  |  ${dateRange}`, pageWidth / 2, 24, { align: 'center' });

  doc.setFontSize(9);
  doc.text(translate('Generated: {{date}}', { date: new Date().toLocaleString(getLocale()) }), margin, 31);
  doc.text(translate('Total Trades: {{count}}', { count: filteredHistory.length }), pageWidth - margin, 31, { align: 'right' });

  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  doc.line(margin, 33, pageWidth - margin, 33);

  const headers: string[] = [
    'Order ID', 'Symbol', 'Type', 'Size', 'Margin', 'Currency',
    'Open Price', 'Open Time', 'Close Price', 'Close Time'
  ];
  if (cols.sl) headers.push('S/L');
  if (cols.tp) headers.push('T/P');
  if (cols.swap) headers.push('Swap');
  if (cols.commission) headers.push('Commission');
  headers.push('Profit');

  const body = filteredHistory.map(row => {
    const cells: string[] = [
      row.id.slice(0, 8),
      row.symbol,
      translate(row.side === 'long' ? 'BUY' : 'SELL'),
      row.amount.toFixed(4),
      row.margin.toFixed(2),
      getCurrencyForSymbol(row.symbol, displayCurrency),
      formatPrice(row.entry_price, row.symbol),
      formatDateTime(row.open_time),
      formatPrice(row.exit_price, row.symbol),
      formatDateTime(row.close_time)
    ];
    if (cols.sl) cells.push('--');
    if (cols.tp) cells.push('--');
    if (cols.swap) cells.push((row.accumulated_swap_cost || 0).toFixed(2));
    if (cols.commission) cells.push((row.spread_cost || 0).toFixed(2));
    cells.push(row.pnl.toFixed(2));
    return cells;
  });

  const profitColIndex = headers.length - 1;
  const typeColIndex = 2;

  autoTable(doc, {
    startY: 36,
    head: [headers.map(header => translate(header, header === 'Swap' ? { context: 'financing' } : undefined))],
    body,
    theme: 'grid',
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      cellPadding: 2.5,
      halign: 'left',
    },
    bodyStyles: {
      fontSize: 7,
      cellPadding: 2,
      textColor: [40, 40, 40],
    },
    alternateRowStyles: {
      fillColor: [245, 247, 250],
    },
    columnStyles: {
      0: { cellWidth: 18, font: 'courier', fontSize: 6.5 },
      3: { halign: 'right' },
      4: { halign: 'right' },
      6: { halign: 'right', font: 'courier', fontSize: 6.5 },
      7: { fontSize: 6.5 },
      8: { halign: 'right', font: 'courier', fontSize: 6.5 },
      9: { fontSize: 6.5 },
      [profitColIndex]: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: margin, right: margin },
    didParseCell(data) {
      if (data.section === 'body') {
        if (data.column.index === profitColIndex) {
          const val = parseFloat(data.cell.raw as string);
          if (val >= 0) {
            data.cell.styles.textColor = [22, 163, 74];
          } else {
            data.cell.styles.textColor = [220, 38, 38];
          }
        }
        if (data.column.index === typeColIndex) {
          const side = filteredHistory[data.row.index]?.side;
          if (side === 'long') {
            data.cell.styles.textColor = [22, 163, 74];
            data.cell.styles.fontStyle = 'bold';
          } else if (side === 'short') {
            data.cell.styles.textColor = [220, 38, 38];
            data.cell.styles.fontStyle = 'bold';
          }
        }
      }
    },
    didDrawPage(data) {
      const pageH = doc.internal.pageSize.getHeight();
      const pageNum = doc.getCurrentPageInfo().pageNumber;
      const totalPages = doc.getNumberOfPages();

      doc.setDrawColor(200, 200, 200);
      doc.setLineWidth(0.3);
      doc.line(margin, pageH - 12, pageWidth - margin, pageH - 12);

      doc.setFontSize(7.5);
      doc.setTextColor(130, 130, 130);
      doc.setFont('helvetica', 'normal');
      addBrandLogo(doc, logo, margin, pageH - 11, 6);
      doc.text('HFM', margin + 8, pageH - 7.5);
      doc.text(translate('Page {{page}} of {{pages}}', { page: pageNum, pages: totalPages }), pageWidth - margin, pageH - 8, { align: 'right' });

      if (pageNum > 1) {
        addBrandLogo(doc, logo, margin, 4, 10);
      }
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || 180;
  const pageH = doc.internal.pageSize.getHeight();

  if (finalY + 25 > pageH - 15) {
    doc.addPage();
  }

  const summaryY = finalY + 25 > pageH - 15 ? 25 : finalY + 10;

  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  doc.line(margin, summaryY, pageWidth - margin, summaryY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(60, 60, 60);
  const profitLabel = translate('Total Profit:');
  doc.text(profitLabel, margin, summaryY + 8);
  const profitX = margin + doc.getTextWidth(profitLabel) + 6;

  const profitStr = new Intl.NumberFormat(getLocale(), { style: 'currency', currency: displayCurrency, signDisplay: 'exceptZero' }).format(totalProfit);
  if (totalProfit >= 0) {
    doc.setTextColor(22, 163, 74);
  } else {
    doc.setTextColor(220, 38, 38);
  }
  doc.setFontSize(14);
  doc.text(profitStr, profitX, summaryY + 8);

  const typeLabel2 = tradeType === 'all' ? 'all' : tradeType;
  doc.save(`hfm_trade_statement_${typeLabel2}_${new Date().toISOString().slice(0, 10)}.pdf`);
}
