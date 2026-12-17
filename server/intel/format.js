// Number formatting for farmer-facing text: 1150 -> "1,150", 2.5 -> "2.5".
export function formatNumber(n) {
  const abs = Math.abs(n);
  const decimals = abs >= 100 ? 0 : 2;
  const rounded = Number(n.toFixed(decimals));
  const [int, frac] = String(Math.abs(rounded)).split(".");
  const sign = rounded < 0 ? "-" : "";
  return sign + int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
}
