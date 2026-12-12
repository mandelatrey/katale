export default function MarketList({ markets, prices, selectedMarket, onSelect, getPriceForMarket, loading, commodityUnit, isMobile, currency = 'UGX' }) {
  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '48px 0', color: 'var(--text-subtle)' }}>
        <div className="dash-spinner" style={{ marginBottom: 12 }} aria-hidden="true"></div>
        <div style={{ fontSize: 12 }}>Loading prices…</div>
      </div>
    );
  }

  const safeMarkets = Array.isArray(markets) ? markets : [];
  const sortedMarkets = [...safeMarkets].sort((a, b) => {
    const priceA = getPriceForMarket(a._id);
    const priceB = getPriceForMarket(b._id);
    if (priceA === 'N/A' && priceB === 'N/A') return 0;
    if (priceA === 'N/A') return 1;
    if (priceB === 'N/A') return -1;
    return priceA - priceB;
  });

  const fmt = (v) => {
    if (v === 'N/A') return '—';
    if (currency === 'USD') {
      return (v / 3700).toFixed(2);
    }
    return Math.round(v).toLocaleString();
  };

  const unit = commodityUnit || 'kg';
  const bestId = sortedMarkets.find(m => getPriceForMarket(m._id) !== 'N/A')?._id;

  return (
    <ul className="market-list" aria-label="Markets, cheapest first">
      {sortedMarkets.map((m) => {
        const price = getPriceForMarket(m._id);
        const isSelected = selectedMarket?._id === m._id;
        const hasPrice = price !== 'N/A';
        const isBest = m._id === bestId;

        return (
          <li key={m._id}>
            <button
              type="button"
              onClick={() => onSelect(m)}
              aria-pressed={isSelected}
              className={`market-row${isSelected ? ' is-selected' : ''}`}
            >
              <span className="market-row-top">
                <span className="market-row-name">{m.name}</span>
                <span className="market-row-price">
                  {hasPrice ? (
                    <>
                      <span className="market-row-cur">{currency}</span>
                      <span className={isBest ? 'ledger-total' : undefined}>{fmt(price)}</span>
                      <span className="market-row-unit">/{unit}</span>
                    </>
                  ) : (
                    <span className="market-row-none">No price yet</span>
                  )}
                </span>
              </span>
              <span className="market-row-meta">
                <span>{m.district}, {m.region} region{isBest ? '. Cheapest today' : ''}</span>
                {hasPrice && (
                  <span className="market-row-range">
                    Wholesale <span className="figure">{fmt(price * 0.95)}</span>, retail <span className="figure">{fmt(price * 1.05)}</span>
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
