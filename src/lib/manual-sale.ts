import { createHash, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { ApiInputError, integerField, optionalText, textField } from './api-input'
import { customerPhoneField, customerPostalCodeField } from './customer-contact-input'
import { assertProductPublished, InventoryError, inventoryKey, recordOrderInventoryEvent, reserveInventory } from './inventory'
import { buildInvoiceSnapshot } from './invoice'
import { toAsciiDigits } from './localized-input'
import { productPricing } from './pricing'
import { MANUAL_PAYMENT_LABELS, SALES_CHANNEL_LABELS, type ManualPaymentMethod, type ManualSalesChannel } from './sales-channel'
import { readSiteSettings } from './site-settings'

const MAX_ORDER_LINES = 50
const MAX_MONEY = 2_147_483_647
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export class ManualSaleError extends ApiInputError {
  constructor(message: string, readonly code: string, status = 409) {
    super(message, status)
  }
}

function parseItem(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiInputError('مشخصات کالای فروش نامعتبر است.')
  const item = raw as Record<string, unknown>
  return {
    productId: textField(item.productId, 'شناسهٔ کالا', 128),
    size: integerField(item.size, 'سایز', 1),
    color: textField(item.color, 'رنگ', 100),
    quantity: integerField(item.quantity, 'تعداد', 1),
    unitPrice: integerField(item.unitPrice, 'مبلغ هر جفت', 1),
  }
}

export function parseManualSale(body: Record<string, unknown>) {
  const { channel, paymentMethod, fulfillment } = body
  if (typeof channel !== 'string' || channel === 'ONLINE' || !Object.hasOwn(SALES_CHANNEL_LABELS, channel)) {
    throw new ApiInputError('کانال فروش را انتخاب کنید.')
  }
  if (typeof paymentMethod !== 'string' || !Object.hasOwn(MANUAL_PAYMENT_LABELS, paymentMethod)) {
    throw new ApiInputError('روش پرداخت را انتخاب کنید.')
  }
  if (fulfillment !== 'DELIVERED' && fulfillment !== 'PROCESSING') {
    throw new ApiInputError('وضعیت تحویل را انتخاب کنید.')
  }
  const platform = channel === 'OTHER_PLATFORM' ? textField(body.platform, 'نام پلتفرم', 80) : null
  const delivered = fulfillment === 'DELIVERED'
  const recipientName = delivered ? optionalText(body.recipientName ?? null, 'نام مشتری', 120) : textField(body.recipientName, 'نام گیرنده', 120)
  const address = delivered ? optionalText(body.address ?? null, 'نشانی', 500) : textField(body.address, 'نشانی ارسال', 500)
  const phone = customerPhoneField(body.phone ?? null, delivered) ?? ''
  const postalCode = customerPostalCodeField(body.postalCode ?? null, delivered)
  const shippingCost = integerField(body.shippingCost === undefined ? 0 : body.shippingCost, 'هزینهٔ ارسال')
  const idempotencyKey = textField(body.idempotencyKey, 'شناسهٔ درخواست', 36).toLowerCase()
  if (!UUID.test(idempotencyKey)) throw new ApiInputError('شناسهٔ ثبت فروش نامعتبر است.')
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > MAX_ORDER_LINES) {
    throw new ApiInputError('برای هر فروش یک تا ۵۰ ردیف کالا انتخاب کنید.')
  }
  const items = body.items.map(parseItem)
  if (new Set(items.map(item => inventoryKey(item.productId, item.size, item.color))).size !== items.length) {
    throw new ApiInputError('تعداد هر ترکیب رنگ و سایز را در یک ردیف وارد کنید.')
  }
  return {
    channel: channel as ManualSalesChannel, paymentMethod: paymentMethod as ManualPaymentMethod,
    fulfillment: fulfillment as 'DELIVERED' | 'PROCESSING',
    platform, recipientName, address: address ?? '', phone, postalCode, shippingCost, idempotencyKey, items,
  }
}

type ManualSale = ReturnType<typeof parseManualSale>

export async function findManualSaleProducts(client: Pick<PrismaClient, '$queryRaw' | 'product'>, query: string) {
  const q = toAsciiDigits(query.trim()).replace(/ك/g, 'ک').replace(/ي/g, 'ی')
  if (q.length > 120) throw new ApiInputError('عبارت جستجو بیش از حد طولانی است.')
  if (q.length < 2) return []

  // Normalize stored names/codes, and bind the literal search pattern.
  const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  const matches = await client.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT p."id" FROM "Product" p
    WHERE p."status" = 'PUBLISHED' AND p."inventoryConfigured" AND EXISTS (
      SELECT 1 FROM "ProductVariant" v WHERE v."productId" = p."id" AND v."isActive"
    ) AND (
      translate(p."name", '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩كي', '01234567890123456789کی') ILIKE ${pattern}
      OR translate(p."code", '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩كي', '01234567890123456789کی') ILIKE ${pattern}
    ) ORDER BY p."name", p."id" LIMIT 12
  `)
  if (!matches.length) return []
  const products = await client.product.findMany({
    where: { id: { in: matches.map(row => row.id) }, status: 'PUBLISHED', inventoryConfigured: true },
    select: {
      id: true, code: true, name: true, price: true, salePrice: true, saleStartsAt: true, saleEndsAt: true,
      variants: {
        where: { isActive: true }, select: { size: true, color: true, stock: true },
        orderBy: [{ size: 'asc' }, { color: 'asc' }], take: 500,
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })
  const now = new Date()
  return products.flatMap(row => row.price === null ? [] : [{
    id: row.id, code: row.code, name: row.name, price: productPricing({ ...row, price: row.price }, now).effectivePrice, variants: row.variants,
  }])
}

export async function recordManualSale(
  client: Pick<PrismaClient, 'order' | '$transaction'>,
  sale: ManualSale,
  actor: { id: string; name?: string | null },
  releaseExpired?: () => Promise<unknown>,
) {
  const { idempotencyKey, items, ...details } = sale
  const checkoutKey = `manual-sale:${actor.id}:${idempotencyKey}`
  const sortedItems = [...items].sort((left, right) => left.productId.localeCompare(right.productId) ||
    left.size - right.size || left.color.localeCompare(right.color))
  const checkoutFingerprint = createHash('sha256').update(JSON.stringify({ ...details, items: sortedItems })).digest('hex')
  const findReplay = async () => {
    const existing = await client.order.findUnique({
      where: { checkoutKey },
      select: { id: true, total: true, checkoutFingerprint: true, invoice: { select: { id: true } } },
    })
    if (!existing) return null
    if (existing.checkoutFingerprint !== checkoutFingerprint) {
      throw new ManualSaleError('این درخواست قبلاً با جزئیات دیگری ثبت شده است. فروش ثبت‌شده را در سفارش‌ها بررسی کنید.', 'MANUAL_SALE_KEY_REUSED')
    }
    if (!existing.invoice) throw new ManualSaleError('فاکتور فروش ثبت‌شده در دسترس نیست.', 'MANUAL_SALE_INVOICE_MISSING')
    return { id: existing.id, invoiceId: existing.invoice.id, total: existing.total, replayed: true }
  }

  const previous = await findReplay()
  if (previous) return previous
  try {
    await releaseExpired?.()
    return await client.$transaction(async tx => {
      const productIds = [...new Set(items.map(item => item.productId))]
      const products = await tx.product.findMany({
        where: { id: { in: productIds } }, select: { id: true, name: true, price: true, pricingVersion: true, status: true },
      })
      const byId = new Map(products.map(product => [product.id, product]))
      const priceVersions = new Map(products.map(product => [product.id, product.pricingVersion]))
      let subtotal = 0
      let merchandise = 0
      const orderItems = items.map(({ unitPrice, ...item }) => {
        const product = byId.get(item.productId)
        if (!product) throw new InventoryError('یکی از کالاهای انتخاب‌شده دیگر در دسترس نیست.', 409, 'STOCK_UNAVAILABLE')
        assertProductPublished(product, item)
        if (product.price === null) throw new InventoryError('قیمت یکی از محصولات معتبر نیست.', 409, 'PRODUCT_UNAVAILABLE')
        // The administrator confirms the actual price charged. Keep the list
        // price for discounts without inventing a discount for a higher sale.
        const originalPrice = Math.max(product.price, unitPrice)
        subtotal += originalPrice * item.quantity
        merchandise += unitPrice * item.quantity
        return { ...item, productName: product.name, price: unitPrice, originalPrice }
      })
      const total = merchandise + details.shippingCost
      if (subtotal > MAX_MONEY || total > MAX_MONEY) throw new ApiInputError('مبلغ فروش از سقف مجاز بیشتر است.')

      const id = randomUUID()
      const context = { orderId: id, actorId: actor.id, actorName: actor.name || undefined }
      // Uses the same locks and compare-and-decrement as online checkout.
      const variants = await reserveInventory(tx, items, { expectedPricingVersions: priceVersions, requirePublished: true, context: { ...context, note: 'کسر موجودی هنگام ثبت فروش دستی' } })
      const reservedItems = orderItems.map(item => {
        const variantId = variants.get(inventoryKey(item.productId, item.size, item.color))
        if (!variantId) throw new InventoryError('ترکیب موجودی یافت نشد.', 409, 'INVENTORY_CONFLICT')
        return { ...item, variantId }
      })
      const shippingMethodName = details.fulfillment === 'PROCESSING' ? 'ارسال فروش دستی'
        : details.channel === 'IN_PERSON' ? 'تحویل حضوری' : 'تحویل ثبت‌شده'
      const order = await tx.order.create({
        data: {
          id, checkoutKey, checkoutFingerprint, salesChannel: details.channel, salesPlatform: details.platform, salesRecordedById: actor.id,
          status: details.fulfillment, verified: true, paymentStatus: 'PAID', paymentMethod: details.paymentMethod,
          address: details.address, phone: details.phone, postalCode: details.postalCode, recipientName: details.recipientName,
          shippingMethodName, shippingCost: details.shippingCost, subtotal, productDiscount: subtotal - merchandise, total,
          items: { create: reservedItems },
        },
        include: {
          user: { select: { name: true, email: true } },
          items: { include: { product: { select: { name: true } } } },
        },
      })
      const settings = await readSiteSettings(tx)
      const invoice = await tx.invoice.create({ data: { orderId: order.id, snapshot: { ...buildInvoiceSnapshot(order, settings.storeName) } }, select: { id: true } })
      await recordOrderInventoryEvent(tx, order.items, 'SALE', { ...context, note: 'ثبت پرداخت فروش دستی' })
      if (details.fulfillment === 'DELIVERED') {
        await recordOrderInventoryEvent(tx, order.items, 'SHIPMENT', { ...context, note: 'تحویل کالای فروش دستی' })
      }
      return { id: order.id, invoiceId: invoice.id, total: order.total, replayed: false }
    }, { maxWait: 5000, timeout: 15000 })
  } catch (error) {
    // A concurrent replay can lose the inventory race before reaching the
    // order's unique constraint. Retry the lookup after that transaction exits.
    const replay = await findReplay()
    if (replay) return replay
    throw error
  }
}
