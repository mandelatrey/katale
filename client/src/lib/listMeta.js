import {
  Check, Clock3, X, RotateCcw, Truck, BadgeCheck, Ban,
  Smartphone, Landmark, Banknote, FileSignature,
  ArrowDownLeft, ArrowUpRight,
  TrendingUp, BarChart3, Store, Map as MapIcon,
} from 'lucide-react';

// tone → colour is defined once in data-table.css (.tone-green etc.)

export const PAYMENT_STATUS = {
  completed: { label: 'Completed', tone: 'green', icon: Check },
  pending:   { label: 'Pending',   tone: 'amber', icon: Clock3 },
  failed:    { label: 'Failed',    tone: 'red',   icon: X },
  refunded:  { label: 'Refunded',  tone: 'gray',  icon: RotateCcw },
};

export const TXN_STATUS = {
  pending:    { label: 'Pending',    tone: 'amber', icon: Clock3 },
  confirmed:  { label: 'Confirmed',  tone: 'blue',  icon: BadgeCheck },
  in_transit: { label: 'In transit', tone: 'violet', icon: Truck },
  delivered:  { label: 'Delivered',  tone: 'green', icon: Check },
  cancelled:  { label: 'Cancelled',  tone: 'gray',  icon: Ban },
};

export const PAYMENT_METHOD = {
  mobile_money:  { label: 'Mobile money',  icon: Smartphone },
  bank_transfer: { label: 'Bank transfer', icon: Landmark },
  cash:          { label: 'Cash',          icon: Banknote },
  cheque:        { label: 'Cheque',        icon: FileSignature },
};

export const TXN_TYPE = {
  buy:  { label: 'Buy',  tone: 'green', icon: ArrowDownLeft },
  sell: { label: 'Sell', tone: 'blue',  icon: ArrowUpRight },
};

export const REPORT_TYPE = {
  price_trend:      { label: 'Price trend',      tone: 'blue',   icon: TrendingUp },
  trade_volume:     { label: 'Trade volume',     tone: 'violet', icon: BarChart3 },
  market_activity:  { label: 'Market activity',  tone: 'green',  icon: Store },
  regional_summary: { label: 'Regional summary', tone: 'amber',  icon: MapIcon },
};
