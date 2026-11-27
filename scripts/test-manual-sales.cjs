const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { transformSync } = require('esbuild')
const { memoryInventory } = require('./helpers/inventory-memory.cjs')

const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const loaded = { exports: {} }
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', `${file}.ts`), 'utf8')
  vm.runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022' }).code, {
    module: loaded, Date, Error, RangeError, Buffer,
    require(name) {
      if (name === './site-settings') return { readSiteSettings: async () => ({ storeName: 'پانیک' }) }
      if (name === 'next/server') return { NextResponse: Response }
      if (name.startsWith('./')) return load(name.slice(2))
      if (name === 'node:crypto' || name === '@prisma/client') return require(name)
      throw new Error(`Unexpected dependency ${name}`)
    },
  })
  cache.set(file, loaded.exports)
  return loaded.exports
}

const { findManualSaleProducts, parseManualSale, recordManualSale } = load('manual-sale')
const { reserveInventory } = load('inventory')
const actor = { id: 'admin', name: 'مدیر' }
const item = { productId: 'shoe', size: 38, color: 'مشکی', quantity: 1, unitPrice: 2900000 }
const input = (overrides = {}) => ({
  channel: 'IN_PERSON', paymentMethod: 'manual_card_terminal', fulfillment: 'DELIVERED',
  idempotencyKey: randomUUID(), items: [item], ...overrides,
})
const plain = value => JSON.parse(JSON.stringify(value))

function shop({ invoiceError, status = 'PUBLISHED' } = {}) {
  const warehouse = memoryInventory({
    products: [{ id: 'shoe', name: 'کتانی پانیک', status, price: 3500000, pricingVersion: 0, inventoryConfigured: true, stock: 4 }],
    variants: [
      { id: 'black', productId: 'shoe', size: 38, color: 'مشکی', stock: 1, damagedStock: 0, isActive: true },
      { id: 'cream', productId: 'shoe', size: 38, color: 'کرم', stock: 3, damagedStock: 0, isActive: true },
    ],
  })
  let sales = [], invoices = []
  return {
    warehouse,
    sales: () => sales,
    invoices: () => invoices,
    prisma: {
      order: { async findUnique({ where }) {
        const order = sales.find(row => row.checkoutKey === where.checkoutKey)
        return order ? { ...order, invoice: invoices.find(row => row.orderId === order.id) } : null
      } },
      $transaction: callback => warehouse.prisma.$transaction(async tx => {
        const newSales = sales.slice(), newInvoices = invoices.slice()
        const result = await callback({
          ...tx,
          order: { async create({ data }) {
            if (newSales.some(order => order.checkoutKey === data.checkoutKey)) throw new Error('duplicate key')
            const order = { ...data, user: null, createdAt: new Date(), items: data.items.create.map(line => ({
              ...line, product: { name: line.productName },
            })) }
            newSales.push(order)
            return order
          } },
          invoice: { async create({ data }) {
            if (invoiceError) throw invoiceError
            const invoice = { ...data, id: newInvoices.length + 1 }
            newInvoices.push(invoice)
            return invoice
          } },
        })
        sales = newSales
        invoices = newInvoices
        return result
      }),
    },
  }
}

test('Unpublished products reject new manual sales and reservations but allow existing orders to finish', async () => {
  for (const status of ['DRAFT', 'ARCHIVED']) {
    const store = shop({ status })
    const before = store.warehouse.state()
    await assert.rejects(recordManualSale(store.prisma, parseManualSale(input()), actor), error => error.code === 'PRODUCT_UNAVAILABLE')
    await assert.rejects(store.warehouse.prisma.$transaction(tx => reserveInventory(tx, [item], { requirePublished: true })), error => error.code === 'PRODUCT_UNAVAILABLE')
    assert.deepEqual(store.warehouse.state(), before)
    assert.equal(store.sales().length, 0)
    await store.warehouse.prisma.$transaction(tx => reserveInventory(tx, [item], { allowLegacy: true }))
    assert.equal(store.warehouse.state().variants.find(variant => variant.id === 'black').stock, 0)
  }
})

test('Guest pick-up is permitted, dispatch requires normalized recipient data, and duplicate lines are rejected', () => {
  const guest = parseManualSale(input())
  assert.equal(guest.recipientName, null)
  assert.equal(guest.phone, '')
  assert.throws(() => parseManualSale(input({ channel: 'ONLINE' })))
  assert.throws(() => parseManualSale(input({ channel: 'OTHER_PLATFORM' })))
  assert.throws(() => parseManualSale(input({ fulfillment: 'PROCESSING', address: 'تبریز' })))
  assert.throws(() => parseManualSale(input({ items: [item, { ...item, quantity: 2 }] })))
  assert.throws(() => parseManualSale(input({ items: [{ ...item, unitPrice: -1 }] })))
  const dispatch = parseManualSale(input({ channel: 'OTHER_PLATFORM', platform: 'بازار محلی', fulfillment: 'PROCESSING',
    recipientName: 'مشتری', phone: '۰۹۱۲۱۲۳۴۵۶۷', postalCode: '۵۱۳۴۵۶۷۸۹۰', address: 'تبریز' }))
  assert.equal(dispatch.platform, 'بازار محلی')
  assert.equal(dispatch.phone, '09121234567')
  assert.equal(dispatch.postalCode, '5134567890')
})

test('Sale snapshots the amount, posts a paid guest order and invoice, and decrements the exact variant once', async () => {
  const state = shop()
  const sale = parseManualSale(input({ shippingCost: 20000 }))
  const saved = await recordManualSale(state.prisma, sale, actor)
  assert.equal(saved.total, 2920000)
  assert.equal(saved.replayed, false)
  const [order] = state.sales(), [invoice] = state.invoices()
  assert.equal(order.user, null)
  assert.equal(order.salesChannel, 'IN_PERSON')
  assert.equal(order.salesRecordedById, actor.id)
  assert.equal(order.verified, true)
  assert.equal(order.paymentStatus, 'PAID')
  assert.equal(order.subtotal, 3500000)
  assert.equal(order.productDiscount, 600000)
  assert.equal(order.items[0].variantId, 'black')
  assert.equal(invoice.snapshot.buyer.name, 'خریدار مهمان')
  assert.equal(invoice.snapshot.items[0].lineTotal, 2900000)
  assert.equal(invoice.snapshot.total, saved.total)
  const inventory = state.warehouse.state()
  assert.deepEqual(inventory.variants.map(variant => variant.stock), [0, 3])
  assert.equal(inventory.products[0].stock, 3)
  assert.deepEqual(inventory.stockMovements.map(movement => movement.type), ['RESERVE', 'SALE', 'SHIPMENT'])

  const replay = await recordManualSale(state.prisma, sale, actor)
  assert.equal(replay.id, saved.id)
  assert.equal(replay.invoiceId, saved.invoiceId)
  assert.equal(replay.replayed, true)
  assert.deepEqual(state.warehouse.state(), inventory)
  await assert.rejects(recordManualSale(state.prisma, { ...sale, shippingCost: 3 }, actor), { code: 'MANUAL_SALE_KEY_REUSED' })
  assert.equal(state.sales().length, 1)
})

test('Concurrent calls with one request key reuse the winning sale after its last pair is consumed', async () => {
  const state = shop()
  const sale = parseManualSale(input())
  const [first, second] = await Promise.all([1, 2].map(() => recordManualSale(state.prisma, sale, actor)))
  assert.equal(first.id, second.id)
  assert.equal(first.invoiceId, second.invoiceId)
  assert.deepEqual([first.replayed, second.replayed].sort(), [false, true])
  assert.equal(state.warehouse.state().products[0].stock, 3)
})

test('Online reservation and a manual sale contend for the same final pair', async () => {
  const state = shop()
  const results = await Promise.allSettled([
    state.warehouse.prisma.$transaction(tx => reserveInventory(tx, [item])),
    recordManualSale(state.prisma, parseManualSale(input()), actor),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'STOCK_UNAVAILABLE')
  assert.deepEqual(state.warehouse.state().variants.map(variant => variant.stock), [0, 3])
})

test('Failed invoice or overflow leaves no order, movements or inventory change', async () => {
  const error = new Error('fixture invoice failure')
  const state = shop({ invoiceError: error })
  const before = state.warehouse.state()
  await assert.rejects(recordManualSale(state.prisma, parseManualSale(input()), actor), failure => failure === error)
  await assert.rejects(recordManualSale(state.prisma, parseManualSale(input({ items: [{ ...item, unitPrice: 2147483647 }], shippingCost: 1 })), actor), { status: 400 })
  assert.deepEqual(state.warehouse.state(), before)
  assert.equal(state.sales().length, 0)
  assert.equal(state.invoices().length, 0)
})

test('Product search is bounded and matches local digit variants with a literal SQL parameter', async () => {
  const client = {
    async $queryRaw(query) {
      assert.match(query.sql, /ILIKE \?/)
      assert.match(query.sql, /LIMIT 12/)
      assert.deepEqual(plain(query.values), ['%622\\%%', '%622\\%%'])
      return [{ id: 'shoe' }]
    },
    product: { async findMany(query) {
      assert.deepEqual(plain(query.select.variants.where), { isActive: true })
      return [{ id: 'shoe', code: '۶۲۲', name: 'سلین', price: 10000, salePrice: 9000, variants: [{ size: 38, color: 'مشکی', stock: 1 }] }]
    } },
  }
  assert.deepEqual(plain(await findManualSaleProducts(client, '۶')), [])
  const [product] = await findManualSaleProducts(client, '۶۲۲%')
  assert.equal(product.price, 9000)
  assert.equal(product.variants[0].stock, 1)
})
