import { NextResponse } from 'next/server'
import type { Product } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { ApiInputError, apiError, integerField, readJsonObject } from '@/lib/api-input'
import { withProductRatings } from '@/lib/product-reviews'
import { productInput, productPricingSnapshot, validateProductPublication, validateProductSale } from '@/lib/catalog-input'
import { productPricing } from '@/lib/pricing'
import { configureInventory, InventoryError, parseInventoryRows } from '@/lib/inventory'
import { productInventory } from '@/lib/inventory-contract'
import { isProductCodeConflict } from '@/lib/product-code'
import { isSameOriginRequest } from '@/lib/request-origin'

const productResponseHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
const nextProductStatus = { DRAFT: 'PUBLISHED', PUBLISHED: 'ARCHIVED', ARCHIVED: 'DRAFT' } as const

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  const { id } = await params
  let decodedId = id
  try { decodedId = decodeURIComponent(id) } catch { /* Keep the original route parameter. */ }
  const product =
    (await prisma.product.findUnique({ where: { id: decodedId }, include: { category: true, variants: true } })) ??
    (await prisma.product.findFirst({ where: { slug: decodedId }, include: { category: true, variants: true } })) ??
    (await prisma.product.findFirst({ where: { slug: id }, include: { category: true, variants: true } }))
  const admin = Boolean(session?.user?.id && session.user.role === 'ADMIN')
  const privateView = admin && product?.id === decodedId
  if (!product || (product.status === 'DRAFT' && !privateView)) {
    return NextResponse.json({ error: 'محصول یافت نشد' }, { status: 404, headers: productResponseHeaders })
  }
  if (product.status === 'ARCHIVED' && !privateView) {
    const { status, id, slug, name, categoryId } = product
    return NextResponse.json({ status, id, slug, name, categoryId }, { headers: productResponseHeaders })
  }
  return NextResponse.json({
    ...productInventory((await withProductRatings([product]))[0], admin),
    ...(product.price === null ? { originalPrice: null, effectivePrice: null, discountAmount: 0, discountPercent: 0, isDiscounted: false }
      : productPricing({ ...product, price: product.price })),
  }, { headers: productResponseHeaders })
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'دسترسی غیرمجاز' }, { status: 401 })
  }
  try {
    const { id } = await params
    const body = await readJsonObject(request)
    const data = productInput(body, false, { draft: true })
    // Absolute inventory edits must be based on the count the administrator saw.
    // Otherwise a checkout between opening and saving the form can be undone.
    if (data.stock !== undefined) throw new ApiInputError('موجودی را برای هر رنگ و سایز در جدول موجودی وارد کنید')
    const existing = await prisma.product.findUnique({ where: { id } })
    if (!existing) throw new ApiInputError('محصول یافت نشد', 404)
    const draft = existing.status === 'DRAFT'
    if (!draft && (data.price === null || data.categoryId === null || data.images?.length === 0)) {
      throw new ApiInputError('قیمت، دسته‌بندی و عکس فقط در پیش‌نویس می‌توانند خالی باشند')
    }
    const guardPricing = ['price', 'salePrice', 'saleStartsAt', 'saleEndsAt'].some(key => key in data)
    const expectedPricing = guardPricing ? productPricingSnapshot(body.expectedPricing) : null
    const pricingConflict = () => NextResponse.json({ error: 'قیمت یا تخفیف محصول تغییر کرده است. فرم محصول را دوباره باز کنید.', code: 'PRODUCT_PRICE_CHANGED' }, { status: 409 })
    const expectedPricingVersion = expectedPricing?.pricingVersion ?? (guardPricing && body.expectedPricingVersion !== undefined ? integerField(body.expectedPricingVersion, 'نسخهٔ قبلی قیمت') : undefined)
    // A legacy form without a version is safe only before the first guarded price
    // write. Every later write requires a version, including an A→B→A change.
    if (guardPricing && ((expectedPricingVersion === undefined && (existing.pricingVersion ?? 0) !== 0) ||
        (expectedPricingVersion !== undefined && expectedPricingVersion !== (existing.pricingVersion ?? 0)))) return pricingConflict()
    if (guardPricing && existing.pricingVersion === 2_147_483_647) throw new ApiInputError('نسخهٔ قیمت به سقف مجاز رسیده است.', 409)
    if (expectedPricing && (expectedPricing.price !== existing.price || expectedPricing.salePrice !== (existing.salePrice ?? null) ||
        expectedPricing.saleStartsAt?.getTime() !== existing.saleStartsAt?.getTime() || expectedPricing.saleEndsAt?.getTime() !== existing.saleEndsAt?.getTime())) return pricingConflict()
    validateProductSale(data, existing)
    const dimensions = { sizes: data.sizes ?? existing.sizes, colors: data.colors ?? existing.colors }
    const dimensionsChanged = JSON.stringify(dimensions.sizes) !== JSON.stringify(existing.sizes) || JSON.stringify(dimensions.colors) !== JSON.stringify(existing.colors)
    if (dimensionsChanged && body.variants === undefined && (!draft || existing.inventoryConfigured)) throw new ApiInputError('با تغییر رنگ یا سایز، جدول موجودی ترکیب‌ها را هم ثبت کنید')
    const rows = body.variants === undefined ? null : parseInventoryRows(body.variants, dimensions.sizes, dimensions.colors)
    const updateUnconfiguredDimensions = dimensionsChanged && !rows
    const expectedVersion = rows ? integerField(body.expectedInventoryVersion, 'نسخهٔ قبلی موجودی') : null
    delete data.sizes
    delete data.colors
    if (data.categoryId) {
      const category = await prisma.category.findUnique({ where: { id: data.categoryId } })
      if (!category) throw new ApiInputError('دسته بندی نامعتبر است')
    }
    // Keep the stock check in the write itself, including size-only edits whose
    // validation depends on the current inventory. A read-then-write is not enough.
    try {
      const product = await prisma.$transaction(async tx => {
        if (rows && expectedVersion !== null) await configureInventory(tx, id, rows, expectedVersion, dimensions, { actorId: session.user.id, actorName: session.user.name || undefined, note: 'اصلاح موجودی در فرم ویرایش محصول' })
        return tx.product.update({
          where: {
            id, status: existing.status, ...expectedPricing,
            ...(updateUnconfiguredDimensions ? { inventoryConfigured: false, inventoryVersion: existing.inventoryVersion } : {}),
            ...(guardPricing ? { pricingVersion: existing.pricingVersion } : {}),
          },
          data: {
            ...data,
            ...(updateUnconfiguredDimensions ? { ...dimensions, inventoryVersion: { increment: 1 } } : {}),
            ...(guardPricing ? { pricingVersion: { increment: 1 } } : {}),
          },
          include: { category: true, variants: true },
        })
      })
      return NextResponse.json(productInventory(product, true))
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
        const current = await prisma.product.findUnique({ where: { id }, select: { status: true, inventoryVersion: true } })
        if (current && current.status !== existing.status) throw new ApiInputError('وضعیت محصول تغییر کرده است؛ فرم محصول را دوباره باز کنید', 409)
        if (current && updateUnconfiguredDimensions && current.inventoryVersion !== existing.inventoryVersion) {
          throw new InventoryError('موجودی محصول تغییر کرده است؛ فرم محصول را دوباره باز کنید', 409, 'PRODUCT_INVENTORY_CHANGED')
        }
        if (guardPricing) return pricingConflict()
      }
      throw error
    }
  } catch (error) {
    if (isProductCodeConflict(error)) return NextResponse.json({ error: 'این کد محصول قبلاً استفاده شده است؛ کد دیگری وارد کنید', code: 'PRODUCT_CODE_EXISTS' }, { status: 409 })
    if (error instanceof InventoryError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    return apiError(error, 'خطا در ویرایش محصول')
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'دسترسی غیرمجاز' }, { status: 401, headers: productResponseHeaders })
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'درخواست از مبدأ نامعتبر ارسال شده است' }, { status: 403, headers: productResponseHeaders })
  }
  try {
    const { id } = await params
    const { status } = await readJsonObject(request)
    if (status !== 'DRAFT' && status !== 'PUBLISHED' && status !== 'ARCHIVED') throw new ApiInputError('وضعیت محصول نامعتبر است')
    const result = await prisma.$transaction(async tx => {
      const [product] = await tx.$queryRaw<Pick<Product, 'id' | 'status' | 'name' | 'code' | 'price' | 'categoryId' | 'images' | 'salePrice' | 'saleStartsAt' | 'saleEndsAt'>[]>`
        SELECT "id", "status", "name", "code", "price", "categoryId", "images", "salePrice", "saleStartsAt", "saleEndsAt"
        FROM "Product" WHERE "id" = ${id} FOR UPDATE
      `
      if (!product) throw new ApiInputError('محصول یافت نشد', 404)
      if (product.status === status) return { id, status }
      if (nextProductStatus[product.status] !== status) throw new ApiInputError('این تغییر وضعیت برای محصول مجاز نیست', 409)
      if (status === 'PUBLISHED') validateProductPublication(product)
      return tx.product.update({ where: { id }, data: { status }, select: { id: true, status: true } })
    })
    return NextResponse.json(result, { headers: productResponseHeaders })
  } catch (error) { return apiError(error, 'تغییر وضعیت محصول انجام نشد') }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'دسترسی غیرمجاز' }, { status: 401 })
  }
  try {
    const { id } = await params
    await prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id }, include: { _count: { select: { orderItems: true, stockMovements: true } } } })
      if (!product) throw new ApiInputError('محصول یافت نشد', 404)
      if (product._count.orderItems > 0) throw new ApiInputError('این محصول سابقه سفارش دارد و برای حفظ سوابق فروش قابل حذف نیست', 409)
      if (product._count.stockMovements > 0) throw new ApiInputError('این محصول سابقه گردش موجودی دارد و برای حفظ سوابق انبار قابل حذف نیست', 409)
      await tx.product.delete({ where: { id } })
    })
    return NextResponse.json({ success: true })
  } catch (error) { return apiError(error, 'خطا در حذف محصول') }
}
