export const SALES_CHANNEL_LABELS = {
  ONLINE: 'فروشگاه آنلاین',
  IN_PERSON: 'فروش حضوری',
  INSTAGRAM: 'اینستاگرام',
  OTHER_PLATFORM: 'سایر پلتفرم‌ها',
} as const

export const MANUAL_PAYMENT_LABELS = {
  manual_cash: 'نقدی',
  manual_card_terminal: 'کارت‌خوان',
  manual_bank_transfer: 'انتقال وجه',
  manual_platform: 'پرداخت در پلتفرم',
  manual_other: 'سایر روش‌ها',
} as const

export const SALES_PAYMENT_METHOD_LABELS = {
  bank_transfer: 'کارت‌به‌کارت / انتقال وجه',
  zarinpal: 'زرین‌پال',
  manual_cash: MANUAL_PAYMENT_LABELS.manual_cash,
  manual_card_terminal: MANUAL_PAYMENT_LABELS.manual_card_terminal,
  manual_platform: MANUAL_PAYMENT_LABELS.manual_platform,
  manual_other: MANUAL_PAYMENT_LABELS.manual_other,
  unknown: 'ثبت‌نشده',
} as const

export const RECORDED_SALES_PAYMENT_METHODS = [
  ...Object.keys(SALES_PAYMENT_METHOD_LABELS).filter(method => method !== 'unknown'),
  'manual_bank_transfer',
]

export type SalesChannel = keyof typeof SALES_CHANNEL_LABELS
export type ManualSalesChannel = Exclude<SalesChannel, 'ONLINE'>
export type ManualPaymentMethod = keyof typeof MANUAL_PAYMENT_LABELS
export type SalesPaymentMethod = keyof typeof SALES_PAYMENT_METHOD_LABELS

export function salesChannelLabel(channel: SalesChannel, platform?: string | null): string {
  return channel === 'OTHER_PLATFORM' && platform ? platform : SALES_CHANNEL_LABELS[channel]
}

export function salesPaymentMethodLabel(raw: string | null | undefined): string {
  const method = raw === 'manual_bank_transfer' ? 'bank_transfer' : raw
  return method && Object.hasOwn(SALES_PAYMENT_METHOD_LABELS, method)
    ? SALES_PAYMENT_METHOD_LABELS[method as SalesPaymentMethod]
    : SALES_PAYMENT_METHOD_LABELS.unknown
}
