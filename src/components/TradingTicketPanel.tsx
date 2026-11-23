import { useState, type ReactNode } from 'react';

export default function TradingTicketPanel({ children, information }: { children: ReactNode; information: ReactNode }) {
  const [tab, setTab] = useState<'trade' | 'information'>('trade');
  return <div className="workspace-ticket-panel">
    <div className="workspace-ticket-tabs" role="tablist" aria-label="Trading panel">
      <button type="button" role="tab" aria-selected={tab === 'trade'} onClick={() => setTab('trade')}>Trade</button>
      <button type="button" role="tab" aria-selected={tab === 'information'} onClick={() => setTab('information')}>Information</button>
    </div>
    <div className="workspace-ticket-content" hidden={tab !== 'trade'} role="tabpanel">{children}</div>
    <div className="workspace-ticket-content" hidden={tab !== 'information'} role="tabpanel">{information}</div>
  </div>;
}
