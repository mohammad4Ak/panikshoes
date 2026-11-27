// Contract double for existing suites focused on auth, discounts and shipping.
// Real variant allocation/locking is exercised by test-inventory and its DB suite.
class InventoryError extends Error {
  constructor(message, status = 409, code = 'STOCK_UNAVAILABLE', details = {}) { super(message); Object.assign(this, { status, code, details }) }
}
const inventoryKey = (productId, size, color) => JSON.stringify([productId, size, color])
function assertProductPublished(product, item) {
  if (product.status === 'DRAFT' || product.status === 'ARCHIVED') {
    throw new InventoryError('یکی از مدل‌های انتخاب‌شده دیگر عرضه نمی‌شود.', 409, 'PRODUCT_UNAVAILABLE', {
      outOfStockDetails: [{ productId: item.productId, name: 'محصول', size: item.size, color: item.color, availableQuantity: 0 }],
    })
  }
}
function totals(items) {
  const result = new Map()
  for (const item of items) result.set(item.productId, (result.get(item.productId) ?? 0) + item.quantity)
  return [...result].sort(([a], [b]) => a.localeCompare(b))
}
async function reserveInventory(tx, items) {
  for (const [productId, quantity] of totals(items)) {
    const changed = await tx.product.updateMany({ where: { id: productId, stock: { gte: quantity } }, data: { stock: { decrement: quantity } } })
    if (changed.count !== 1) {
      const product = await tx.product.findUnique({ where: { id: productId } })
      throw new InventoryError('متأسفیم، موجودی برای این سفارش کافی نیست.', 409, 'STOCK_UNAVAILABLE', {
        outOfStockDetails: [{ productId, name: product?.name ?? 'محصول', availableQuantity: product?.stock ?? 0 }],
      })
    }
  }
  return new Map(items.map(item => [inventoryKey(item.productId, item.size, item.color), `variant:${inventoryKey(item.productId, item.size, item.color)}`]))
}
async function releaseInventory(tx, items) {
  for (const [productId, quantity] of totals(items)) await tx.product.update({ where: { id: productId }, data: { stock: { increment: quantity } } })
}
async function recordOrderInventoryEvent(tx, items, type, context) {
  for (const item of items) await tx.stockMovement.create({ data: { productId: item.productId, type, quantity: item.quantity, orderId: context?.orderId, actorId: context?.actorId, note: context?.note } })
}
module.exports = { assertProductPublished, InventoryError, inventoryKey, reserveInventory, releaseInventory, recordOrderInventoryEvent }
