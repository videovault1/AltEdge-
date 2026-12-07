// Business settings shown in the UI and legal text. Client-safe (NEXT_PUBLIC_ only).

export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'AltEdge';
/** The business name customers see. Use your LLC or DBA, not your personal name. */
export const LEGAL_NAME = process.env.NEXT_PUBLIC_LEGAL_NAME || APP_NAME;
export const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || 'support@example.com';
export const GOVERNING_STATE = process.env.NEXT_PUBLIC_GOVERNING_STATE || 'Florida';

/** Bump this when the terms change: everyone is asked to accept again. */
export const TERMS_VERSION = '2026-12-06';
export const TERMS_UPDATED = 'December 6, 2026';

export const TRIAL_HOURS = 48;

export const PLANS = {
  monthly: { label: 'Monthly', price: '$9.99', per: 'month', note: 'Renews on the same day each month' },
  yearly: { label: 'Yearly', price: '$59.99', per: 'year', note: 'About $5 a month. Renews on the same date each year' },
} as const;
export type PlanKey = keyof typeof PLANS;

export const HELPLINE = {
  national: '1-800-MY-RESET (1-800-697-3738)',
  nationalText: 'call or text 1-800-MY-RESET, or chat at 1800myreset.org',
  florida: '888-ADMIT-IT (888-236-4848)',
};
