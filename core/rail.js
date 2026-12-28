// rail.js — where this charge can actually be switched off.
// The descriptor in the bank message says which pipe the money runs through, and
// that pipe is what the reader has to close. Rules only, no network.

const RAILS = [
  {
    id: 'play',
    test: /\bgoogle\s*\*|google play|play store\b/i,
    chip: 'Switch off in Play Store',
    where: 'Play Store app → Payments and subscriptions → Subscriptions',
  },
  {
    id: 'apple',
    test: /\bapple\.com\/bill|itunes|\bapple\b/i,
    chip: 'Switch off on iPhone',
    where: 'iPhone Settings → your name → Subscriptions',
  },
  {
    id: 'upi-autopay',
    test: /\bupi\s*autopay|\bumn\b|\bautopay\b/i,
    chip: 'Switch off in GPay or PhonePe',
    where: 'GPay or PhonePe → Autopay (or Mandates) → this merchant',
  },
  {
    id: 'si',
    test: /\bsihub\b|razorpay|\bbilldesk\b|\bpayu\b|cashfree|\bstanding instruction\b|\bnach\b|\becs\b|\be-?mandate\b/i,
    chip: 'Switch off at your bank',
    where: 'Bank app → Standing instructions or e-mandate → this merchant',
  },
];

/**
 * Which pipe this bill runs through, and the exact place to close it.
 * A descriptor that names no pipe is still answerable: cancel at the merchant,
 * then check the mandate in the bank app.
 */
export function railOf(charges = []) {
  const text = charges.map((c) => c && c.raw).filter(Boolean).join(' ');
  for (const rail of RAILS) {
    if (rail.test.test(text)) return { id: rail.id, chip: rail.chip, where: rail.where };
  }
  return {
    id: 'merchant',
    chip: 'Cancel with the merchant',
    where: 'Merchant app or site first, then check the mandate in your bank app',
  };
}
