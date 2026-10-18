/** Current-device requests need a location tool before any unlocalized search. */
export function requestsCurrentLocation(value: string): boolean {
  const text = value.normalize("NFKC").trim();
  if (/^(?:请|帮我)?(?:翻译|改写|写故事|创作)|不要定位|无需定位|不用定位|不需要定位/i.test(text)) return false;
  return /自行定位|自动定位|我(?:目前|当前|现在|所在)?(?:的)?(?:地址|位置)|我(?:的)?(?:附近|周边)|离我|\b(?:near\s+me|my\s+(?:current\s+)?(?:location|address))\b/i.test(text);
}
