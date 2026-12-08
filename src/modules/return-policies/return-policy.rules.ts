// Pure return/exchange policy rules. Products reference a policy; everything that used to read
// Product.returnsAllowed / exchangeAllowed / returnDays now reads it through policyFlags().

export const RETURN_WINDOW_OPTIONS = [7, 14, 30, 45, 60, 90] as const;

export interface PolicyInfo {
  returnsAccepted: boolean;
  exchangesAccepted: boolean;
  windowDays: number;
}

/** Used when a product has no policy and no default exists (should not happen after the migration). */
export const FALLBACK_POLICY: PolicyInfo = { returnsAccepted: true, exchangesAccepted: true, windowDays: 30 };

/** The flags product DTOs and the return/exchange services keep using. */
export function policyFlags(policy: PolicyInfo | null | undefined): { returnsAllowed: boolean; exchangeAllowed: boolean; returnDays: number } {
  const p = policy ?? FALLBACK_POLICY;
  return { returnsAllowed: p.returnsAccepted, exchangeAllowed: p.exchangesAccepted, returnDays: p.windowDays };
}

/** The buyer-facing "Conditions of return" bullets, generated from the policy. */
export function conditionsOfReturn(policy: PolicyInfo): string[] {
  if (!policy.returnsAccepted && !policy.exchangesAccepted) return ['Returns and exchanges are not accepted for this item'];
  const what = policy.returnsAccepted && policy.exchangesAccepted ? 'return or exchange' : policy.returnsAccepted ? 'return' : 'exchange';
  return [
    `Buyer can ${what} this item`,
    `Buyer must ${what === 'exchange' ? 'exchange' : 'return'} item within ${policy.windowDays} days of delivery`,
    'Buyer is responsible for return postage costs',
    "Buyer is responsible for loss in value (as agreed upon with seller) if an item isn't returned in original condition",
  ];
}

/** Snaps any number of days to the closest allowed window (ties go to the longer window). */
export function nearestReturnWindow(days: number): number {
  let best: number = RETURN_WINDOW_OPTIONS[0];
  for (const option of RETURN_WINDOW_OPTIONS) {
    if (Math.abs(option - days) <= Math.abs(best - days)) best = option;
  }
  return best;
}
