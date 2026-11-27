import { NextResponse } from 'next/server'
import { apiError, readJsonObject } from '@/lib/api-input'
import { auth } from '@/lib/auth'
import { InventoryError } from '@/lib/inventory'
import { findManualSaleProducts, ManualSaleError, parseManualSale, recordManualSale } from '@/lib/manual-sale'
import { expireUnpaidOrders, PaymentError, privatePaymentHeaders, requireSameOrigin } from '@/lib/payments'
import { prisma } from '@/lib/prisma'

function failure(error: unknown, fallback: string) {
  if (error instanceof InventoryError || error instanceof PaymentError || error instanceof ManualSaleError) {
    const details = error instanceof InventoryError ? error.details : {}
    return NextResponse.json({ error: error.message, code: error.code, ...details }, { status: error.status, headers: privatePaymentHeaders })
  }
  const response = apiError(error, fallback)
  for (const [key, value] of Object.entries(privatePaymentHeaders)) response.headers.set(key, value)
  return response
}

export async function GET(request: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: privatePaymentHeaders })
  if (session.user.role !== 'ADMIN') return NextResponse.json({ error: 'دسترسی غیرمجاز' }, { status: 403, headers: privatePaymentHeaders })
  try {
    const products = await findManualSaleProducts(prisma, new URL(request.url).searchParams.get('q') ?? '')
    return NextResponse.json({ products }, { headers: privatePaymentHeaders })
  } catch (error) {
    return failure(error, 'جستجوی محصولات انجام نشد.')
  }
}

export async function POST(request: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: privatePaymentHeaders })
  if (session.user.role !== 'ADMIN') return NextResponse.json({ error: 'دسترسی غیرمجاز' }, { status: 403, headers: privatePaymentHeaders })
  try {
    requireSameOrigin(request)
    const sale = parseManualSale(await readJsonObject(request))
    const productIds = [...new Set(sale.items.map(item => item.productId))]
    const result = await recordManualSale(prisma, sale, session.user, () => expireUnpaidOrders(new Date(), undefined, { productIds, couponCode: null }))
    return NextResponse.json(result, { status: result.replayed ? 200 : 201, headers: privatePaymentHeaders })
  } catch (error) {
    return failure(error, 'ثبت فروش انجام نشد.')
  }
}
