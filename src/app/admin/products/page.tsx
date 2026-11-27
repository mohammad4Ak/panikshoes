'use client'

import { useState, useEffect, useRef } from 'react'
import type { ProductStatus } from '@prisma/client'
import Link from 'next/link'
import { Plus, Pencil, Trash2, Eye, X, ArrowUp, ArrowDown } from 'lucide-react'
import MultiImageInput from '@/components/admin/MultiImageInput'
import EnhancedSelect from '@/components/ui/EnhancedSelect'
import PersianDatePicker from '@/components/ui/PersianDatePicker'
import FormattedNumberInput from '@/components/ui/FormattedNumberInput'
import ProductPriceBulk from '@/components/admin/ProductPriceBulk'
import { PRODUCT_PRICE_BULK_LIMIT } from '@/lib/product-price-bulk-contract'
import { formatPrice } from '@/lib/utils'
import { productPricing } from '@/lib/pricing'
import { toAsciiDigits } from '@/lib/localized-input'
import styles from '@/components/admin/admin.module.css'
import productStyles from './products.module.css'

interface Specification { name: string; value: string }
interface SpecificationRow extends Specification { key: number }
interface InventoryVariant { id: string; size: number; color: string; stock: number; isActive: boolean }
const specificationPresets = ['برند', 'جنس رویه', 'جنس زیره', 'ارتفاع پاشنه', 'نوع بسته‌شدن', 'کشور تولید']
const specificationNameKey = (name: string) => name.trim().toLocaleLowerCase('fa-IR').normalize('NFKC')

interface Product {
  id: string
  code: string
  name: string
  slug: string
  description: string
  price: number | null
  pricingVersion?: number
  salePrice?: number | null
  saleStartsAt?: string | null
  saleEndsAt?: string | null
  images: string[]
  type: 'SNEAKER' | 'FORMAL'
  sizes: number[]
  colors: string[]
  stock: number
  inventoryConfigured?: boolean
  inventoryVersion?: number
  legacyStock?: number
  variants?: InventoryVariant[]
  featured: boolean
  status?: ProductStatus
  categoryId: string | null
  category: { name: string } | null
  specifications?: Specification[]
}

const emptyForm = {
  name: '',
  code: '',
  description: '',
  price: '',
  salePrice: '',
  saleStartsAt: '',
  saleEndsAt: '',
  images: [] as string[],
  categoryId: '',
  sizes: '',
  colors: '',
  variantStocks: {} as Record<string, string>,
  featured: false,
  specifications: [] as SpecificationRow[],
}

const variantKey = (size: number, color: string) => JSON.stringify([size, color])
const MAX_STOCK = 2_147_483_647
const normalizeProductSearch = (value: string) => toAsciiDigits(value).trim().toLocaleLowerCase('fa-IR').replace(/ي/g, 'ی').replace(/ك/g, 'ک')
const productStatusLabels: Record<ProductStatus, string> = { DRAFT: 'پیش‌نویس', PUBLISHED: 'منتشرشده', ARCHIVED: 'بایگانی‌شده' }
const nextProductStatus: Record<ProductStatus, ProductStatus> = { DRAFT: 'PUBLISHED', PUBLISHED: 'ARCHIVED', ARCHIVED: 'DRAFT' }
const productStatusActions: Record<ProductStatus, string> = { PUBLISHED: 'انتشار', ARCHIVED: 'بایگانی', DRAFT: 'بازگرداندن به پیش‌نویس' }
const productStatus = (product: Product): ProductStatus => product.status ?? 'PUBLISHED'
const hasPrice = (product: Product): product is Product & { price: number } => typeof product.price === 'number'
type InventoryBaseline = { version: number | null; configured: boolean; sizes: number[]; colors: string[]; stocks: Record<string, string>; legacyStock: number }

function inventoryDimensions(sizeText: string, colorText: string) {
  const normalized = sizeText.trim().replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - '۰'.charCodeAt(0))).replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - '٠'.charCodeAt(0)))
  const entries = normalized ? normalized.split(/[,،]/).map(value => value.trim()) : []
  const sizes = [...new Set(entries.map(Number))]
  const colors = [...new Set(colorText.split(/[,،]/).map(value => value.trim()).filter(Boolean))]
  let error = ''
  if (entries.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > MAX_STOCK)) error = 'سایزها باید عدد صحیح و بزرگ‌تر از صفر باشند و با کاما جدا شوند؛ مثل ۴۰، ۴۱، ۴۲. سایز اعشاری یا متن نامعتبر ذخیره نمی‌شود.'
  else if (sizes.length > 100 || colors.length > 100 || colors.some(color => color.length > 100)) error = 'حداکثر ۱۰۰ سایز و ۱۰۰ رنگ با نام حداکثر ۱۰۰ نویسه وارد کن.'
  else if (sizes.length * Math.max(colors.length, 1) > 500) error = 'حداکثر ۵۰۰ ترکیب سایز و رنگ می‌توانی تعریف کنی؛ تعداد سایزها یا رنگ‌ها را کمتر کن.'
  const rows = error ? [] : sizes.flatMap(size => (colors.length ? colors : ['-']).map(color => ({ size, color, key: variantKey(size, color) })))
  return { sizes, colors, rows, error }
}

function inventoryBaseline(product: Product): InventoryBaseline {
  const stocks: Record<string, string> = {}
  // Archived combinations keep real stock (including later returns). They stay
  // hidden until their size/color is explicitly re-added to the dimensions.
  for (const variant of product.variants ?? []) stocks[variantKey(variant.size, variant.color)] = String(variant.stock)
  return {
    version: Number.isSafeInteger(product.inventoryVersion) && product.inventoryVersion! >= 0 ? product.inventoryVersion! : null,
    configured: product.inventoryConfigured === true, sizes: [...product.sizes], colors: [...product.colors], stocks,
    legacyStock: product.legacyStock ?? (product.inventoryConfigured ? 0 : product.stock),
  }
}

function dateTimeInput(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const pad = (number: number) => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function discountStatus(product: Product, isDiscounted: boolean) {
  if (isDiscounted) return 'تخفیف فعال'
  if (product.saleStartsAt && new Date(product.saleStartsAt).getTime() > Date.now()) return 'تخفیف زمان‌بندی‌شده'
  return 'تخفیف پایان‌یافته'
}

export default function AdminProductsPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [originalCode, setOriginalCode] = useState<string | null>(null)
  const [originalInventory, setOriginalInventory] = useState<InventoryBaseline | null>(null)
  const [inventoryTouched, setInventoryTouched] = useState(false)
  const [originalPricing, setOriginalPricing] = useState<Pick<Product, 'price' | 'salePrice' | 'saleStartsAt' | 'saleEndsAt' | 'pricingVersion'> | null>(null)
  const [stockConflict, setStockConflict] = useState(false)
  const [priceConflict, setPriceConflict] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const nextSpecificationKey = useRef(0)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [categoryFilter, setCategoryFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<ProductStatus | ''>('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const bulkBusyRef = useRef(false)
  const savingRef = useRef(false)
  const editingProduct = products.find(product => product.id === editingId)
  const isDraft = !editingProduct || productStatus(editingProduct) === 'DRAFT'

  useEffect(() => {
    const controller = new AbortController()
    async function loadProducts() {
      try {
        const responses = await Promise.all([
          fetch('/api/products', { signal: controller.signal, cache: 'no-store' }),
          fetch('/api/categories', { signal: controller.signal, cache: 'no-store' }),
        ])
        const data = await Promise.all(responses.map((response) => response.json().catch(() => null)))
        for (const [index, response] of responses.entries()) {
          if (!response.ok) throw new Error(typeof data[index]?.error === 'string' ? data[index].error : 'دریافت محصولات و دسته‌بندی‌ها انجام نشد.')
          if (!Array.isArray(data[index])) throw new Error('پاسخ محصولات یا دسته‌بندی‌ها معتبر نیست.')
        }
        if (!controller.signal.aborted) {
          const loadedProducts = data[0] as Product[]
          const pricedIds = new Set(loadedProducts.filter(hasPrice).map(product => product.id))
          setProducts(loadedProducts)
          setSelectedIds(previous => previous.some(id => !pricedIds.has(id)) ? previous.filter(id => pricedIds.has(id)) : previous)
          setCategories(data[1])
          setLoadError('')
        }
      } catch (cause) {
        if (!controller.signal.aborted) setLoadError(cause instanceof Error && cause.name !== 'TypeError' ? cause.message : 'ارتباط با سرور برقرار نشد.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void loadProducts()
    return () => controller.abort()
  }, [reloadKey])

  const openCreateModal = () => {
    if (bulkBusyRef.current || savingRef.current) return
    setEditingId(null)
    setOriginalCode(null)
    setOriginalInventory(null)
    setInventoryTouched(false)
    setOriginalPricing(null)
    setStockConflict(false)
    setPriceConflict(false)
    setForm(emptyForm)
    setMessage(null)
    setModalOpen(true)
  }


  const openEditModal = (product: Product) => {
    if (bulkBusyRef.current || savingRef.current) return
    setEditingId(product.id)
    setOriginalCode(product.code)
    const inventory = inventoryBaseline(product)
    setOriginalInventory(inventory)
    setInventoryTouched(false)
    setOriginalPricing({ price: product.price, salePrice: product.salePrice ?? null, saleStartsAt: product.saleStartsAt ?? null, saleEndsAt: product.saleEndsAt ?? null, ...(Number.isSafeInteger(product.pricingVersion) ? { pricingVersion: product.pricingVersion } : {}) })
    setStockConflict(false)
    setPriceConflict(false)
    setForm({
      name: product.name,
      code: product.code,
      description: product.description,
      price: product.price == null ? '' : String(product.price),
      salePrice: product.salePrice == null ? '' : String(product.salePrice),
      saleStartsAt: dateTimeInput(product.saleStartsAt),
      saleEndsAt: dateTimeInput(product.saleEndsAt),
      images: product.images,
      categoryId: product.categoryId ?? '',
      sizes: product.sizes.join(', '),
      colors: product.colors.join(', '),
      variantStocks: inventory.stocks,
      featured: product.featured,
      specifications: (product.specifications ?? []).map((row) => ({ ...row, key: ++nextSpecificationKey.current })),
    })
    setMessage(null)
    setModalOpen(true)
  }

  const addSpecification = (name = '') => {
    const key = ++nextSpecificationKey.current
    setForm((previous) => previous.specifications.length >= 30 ? previous : {
      ...previous, specifications: [...previous.specifications, { key, name, value: '' }],
    })
  }

  const updateSpecification = (key: number, changes: Partial<Specification>) => {
    setForm((previous) => ({ ...previous, specifications: previous.specifications.map((row) => row.key === key ? { ...row, ...changes } : row) }))
  }

  const moveSpecification = (index: number, offset: number) => {
    setForm((previous) => {
      const next = index + offset
      if (next < 0 || next >= previous.specifications.length) return previous
      const specifications = [...previous.specifications]
      ;[specifications[index], specifications[next]] = [specifications[next], specifications[index]]
      return { ...previous, specifications }
    })
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingRef.current || bulkBusyRef.current || stockConflict || priceConflict) return
    const rawCode = form.code.trim()
    if (!/^[A-Za-z0-9۰-۹٠-٩._-]{1,64}$/.test(rawCode)) {
      setMessage({ text: 'کد محصول را با حداکثر ۶۴ نویسه وارد کن؛ فقط حروف انگلیسی، عدد و نشانه‌های خط تیره، زیرخط و نقطه مجاز هستند.', error: true })
      return
    }
    const code = toAsciiDigits(rawCode).toUpperCase()
    const dimensions = inventoryDimensions(form.sizes, form.colors)
    if (dimensions.error) {
      setMessage({ text: dimensions.error, error: true })
      return
    }
    const variants = dimensions.rows.map(row => ({ size: row.size, color: row.color, stock: Number(form.variantStocks[row.key] ?? '0') }))
    if (dimensions.rows.some(row => !/^\d+$/.test(form.variantStocks[row.key] ?? '0')) || variants.some(row => !Number.isSafeInteger(row.stock) || row.stock < 0 || row.stock > MAX_STOCK) || variants.reduce((sum, row) => sum + row.stock, 0) > MAX_STOCK) {
      setMessage({ text: 'موجودی هر ترکیب باید عدد صحیح و نامنفی باشد و مجموع موجودی از سقف مجاز بیشتر نشود.', error: true })
      return
    }
    const dimensionsChanged = !originalInventory || JSON.stringify(dimensions.sizes) !== JSON.stringify(originalInventory.sizes) || JSON.stringify(dimensions.colors) !== JSON.stringify(originalInventory.colors)
    const inventoryChanged = editingId
      ? dimensionsChanged || variants.some(row => row.stock !== Number(originalInventory?.stocks[variantKey(row.size, row.color)] ?? '0')) || Boolean(originalInventory && !originalInventory.configured && inventoryTouched)
      : dimensions.sizes.length > 0 || dimensions.colors.length > 0
    const sendVariants = inventoryChanged && (dimensions.rows.length > 0 || originalInventory?.configured || inventoryTouched)
    if (editingId && sendVariants && originalInventory?.version == null) {
      setStockConflict(true)
      setMessage({ text: 'نسخهٔ موجودی در دسترس نیست؛ موجودی سایز و رنگ را تازه‌سازی کن.', error: true })
      return
    }
    const specifications = form.specifications.map(({ name, value }) => ({ name: name.trim(), value: value.trim() }))
    if (specifications.some((row) => !row.name || !row.value)) {
      setMessage({ text: 'نام و مقدار هر مشخصه را وارد کن یا ردیف خالی را حذف کن.', error: true })
      return
    }
    if (specifications.some((row) => row.name.length > 80 || row.value.length > 500) || specifications.length > 30) {
      setMessage({ text: 'حداکثر ۳۰ مشخصه می‌توانی ثبت کنی؛ نام تا ۸۰ و مقدار تا ۵۰۰ کاراکتر.', error: true })
      return
    }
    const specificationNames = specifications.map((row) => specificationNameKey(row.name))
    if (new Set(specificationNames).size !== specificationNames.length) {
      setMessage({ text: 'نام مشخصه‌ها تکراری است. برای هر مشخصه فقط یک ردیف نگه دار.', error: true })
      return
    }
    if (form.salePrice !== '' && (!Number.isSafeInteger(Number(form.salePrice)) || Number(form.salePrice) < 1 || Number(form.salePrice) >= Number(form.price))) {
      setMessage({ text: 'قیمت بعد از تخفیف باید عدد صحیح، بیشتر از صفر و کمتر از قیمت اصلی باشد.', error: true })
      return
    }
    const saleStartsAt = form.salePrice && form.saleStartsAt ? new Date(form.saleStartsAt) : null
    const saleEndsAt = form.salePrice && form.saleEndsAt ? new Date(form.saleEndsAt) : null
    if ((saleStartsAt && !Number.isFinite(saleStartsAt.getTime())) || (saleEndsAt && !Number.isFinite(saleEndsAt.getTime())) || (saleStartsAt && saleEndsAt && saleEndsAt <= saleStartsAt)) {
      setMessage({ text: 'زمان‌بندی تخفیف معتبر نیست؛ پایان باید بعد از شروع باشد.', error: true })
      return
    }
    savingRef.current = true
    setSaving(true)
    setMessage(null)

    const pricing = {
      price: form.price === '' ? null : Number(form.price), salePrice: form.salePrice === '' ? null : Number(form.salePrice),
      saleStartsAt: saleStartsAt?.toISOString() ?? null, saleEndsAt: saleEndsAt?.toISOString() ?? null,
    }
    // Preserve exact stored timestamps unless their minute-level inputs changed.
    if (originalPricing && form.salePrice !== '') {
      if (form.saleStartsAt === dateTimeInput(originalPricing.saleStartsAt)) pricing.saleStartsAt = originalPricing.saleStartsAt ?? null
      if (form.saleEndsAt === dateTimeInput(originalPricing.saleEndsAt)) pricing.saleEndsAt = originalPricing.saleEndsAt ?? null
    }
    const pricingChanged = !originalPricing || Object.entries(pricing).some(([key, value]) => value !== originalPricing[key as keyof typeof originalPricing])
    const payload = {
      name: form.name,
      ...(!editingId || code !== originalCode ? { code } : {}),
      description: form.description,
      ...(pricingChanged ? { ...pricing, ...(editingId ? { expectedPricing: originalPricing } : {}) } : {}),
      ...(isDraft || JSON.stringify(form.images) !== JSON.stringify(editingProduct?.images) ? { images: form.images } : {}),
      categoryId: form.categoryId || null,
      ...(inventoryChanged ? { sizes: dimensions.sizes, colors: dimensions.colors } : {}),
      ...(sendVariants ? { variants, ...(editingId ? { expectedInventoryVersion: originalInventory!.version } : {}) } : {}),
      featured: form.featured,
      specifications,
    }

    try {
      const res = await fetch(editingId ? `/api/products/${editingId}` : '/api/products', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await res.json()

      if (!res.ok) {
        if (data.code === 'PRODUCT_INVENTORY_CHANGED' || data.code === 'PRODUCT_STOCK_CHANGED') setStockConflict(true)
        if (data.code === 'PRODUCT_PRICE_CHANGED') setPriceConflict(true)
        setMessage({ text: data.error || 'خطا در ذخیره محصول', error: true })
        return
      }

      setMessage({ text: isDraft ? 'پیش‌نویس ذخیره شد.' : 'تغییرات محصول ذخیره شد.', error: false })
      setModalOpen(false)
      setLoading(true)
      setReloadKey((value) => value + 1)
    } catch {
      setMessage({ text: 'خطای ارتباط با سرور', error: true })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const refreshStock = async (pricingOnly = false) => {
    if (!editingId || savingRef.current || bulkBusyRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(editingId)}`, { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'دریافت اطلاعات تازه انجام نشد.')
      if (pricingOnly) {
        if (!(isDraft && data.price === null) && (!Number.isSafeInteger(data.price) || data.price < 1)) throw new Error('پاسخ قیمت معتبر نیست.')
        setOriginalPricing({ price: data.price, salePrice: data.salePrice ?? null, saleStartsAt: data.saleStartsAt ?? null, saleEndsAt: data.saleEndsAt ?? null, ...(Number.isSafeInteger(data.pricingVersion) ? { pricingVersion: data.pricingVersion } : {}) })
        setForm(previous => ({ ...previous, price: data.price == null ? '' : String(data.price), salePrice: data.salePrice == null ? '' : String(data.salePrice), saleStartsAt: dateTimeInput(data.saleStartsAt), saleEndsAt: dateTimeInput(data.saleEndsAt) }))
        setPriceConflict(false)
      } else {
        if (typeof data.inventoryConfigured !== 'boolean' || !Number.isSafeInteger(data.inventoryVersion) || data.inventoryVersion < 0 || !Array.isArray(data.sizes) || !Array.isArray(data.colors) || !Array.isArray(data.variants) || data.variants.some((variant: InventoryVariant) => !Number.isSafeInteger(variant.stock) || variant.stock < 0 || typeof variant.isActive !== 'boolean')) throw new Error('پاسخ موجودی معتبر نیست.')
        const inventory = inventoryBaseline(data)
        setOriginalInventory(inventory)
        setInventoryTouched(false)
        setForm(previous => ({ ...previous, sizes: data.sizes.join(', '), colors: data.colors.join(', '), variantStocks: inventory.stocks }))
        setStockConflict(false)
      }
      setMessage({ text: pricingOnly ? 'قیمت و تخفیف تازه بارگذاری شدند. آن‌ها را بررسی کن و سپس تغییرات را ذخیره کن.' : 'موجودی سایز و رنگ تازه بارگذاری شد. تعداد هر ترکیب را بررسی کن و سپس تغییرات را ذخیره کن.', error: false })
    } catch (cause) {
      setMessage({ text: cause instanceof Error && cause.name !== 'TypeError' ? cause.message : 'دریافت موجودی تازه انجام نشد.', error: true })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (bulkBusyRef.current || savingRef.current) return
    if (!confirm('این محصول حذف شود؟')) return
    savingRef.current = true
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(typeof data?.error === 'string' ? data.error : 'خطا در حذف محصول')
      }
      setProducts((prev) => prev.filter((p) => p.id !== id))
      setSelectedIds(previous => previous.filter(selectedId => selectedId !== id))
    } catch (cause) {
      setMessage({ text: cause instanceof Error && cause.name !== 'TypeError' ? cause.message : 'ارتباط با سرور برقرار نشد.', error: true })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const changeProductStatus = async (product: Product) => {
    if (savingRef.current || bulkBusyRef.current || modalOpen || loading || loadError) return
    const status = nextProductStatus[productStatus(product)]
    if (status === 'ARCHIVED' && !confirm(`«${product.name}» بایگانی شود؟ محصول از فروشگاه کنار می‌رود و سابقهٔ سفارش‌ها حفظ می‌شود.`)) return
    savingRef.current = true
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(product.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'تغییر وضعیت محصول انجام نشد.')
      if (data?.id !== product.id || data?.status !== status) throw new Error('پاسخ تغییر وضعیت معتبر نیست.')
      setProducts(previous => previous.map(row => row.id === product.id ? { ...row, status } : row))
      setMessage({ text: `وضعیت «${product.name}» به «${productStatusLabels[status]}» تغییر کرد.`, error: false })
    } catch (cause) {
      setMessage({ text: cause instanceof Error && cause.name !== 'TypeError' ? cause.message : 'ارتباط با سرور برقرار نشد.', error: true })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const normalizedQuery = normalizeProductSearch(searchQuery)
  const filtered = products.filter(p => (!categoryFilter || p.categoryId === categoryFilter) &&
    (!statusFilter || productStatus(p) === statusFilter) && [p.name, p.code].some(value => normalizeProductSearch(value).includes(normalizedQuery)))
  const filteredPriced = filtered.filter(hasPrice)
  const hiddenSelectedCount = selectedIds.filter(id => !filtered.some(product => product.id === id)).length
  const allFilteredSelected = filteredPriced.length > 0 && filteredPriced.every(product => selectedIds.includes(product.id))
  const selectionLocked = bulkBusy || saving || modalOpen || loading || !!loadError
  const selectFiltered = () => {
    if (bulkBusyRef.current || savingRef.current || modalOpen || loading || loadError) return
    if (filteredPriced.length > PRODUCT_PRICE_BULK_LIMIT) { setMessage({ text: 'نتایج بیشتر از ۲۰۰ محصول است؛ فیلتر را محدودتر کن یا محصول‌ها را جداگانه انتخاب کن.', error: true }); return }
    setSelectedIds(filteredPriced.map(product => product.id))
  }
  const toggleProduct = (id: string, checked: boolean) => {
    if (bulkBusyRef.current || savingRef.current || modalOpen || loading || loadError) return
    setSelectedIds(previous => checked ? previous.includes(id) || previous.length >= PRODUCT_PRICE_BULK_LIMIT ? previous : [...previous, id] : previous.filter(value => value !== id))
  }
  const dimensions = inventoryDimensions(form.sizes, form.colors)
  const inventoryTotal = dimensions.rows.reduce((sum, row) => sum + Number(form.variantStocks[row.key] ?? '0'), 0)

  return (
    <div>
      <div className={styles.pageHeader}>
        <div><span className={styles.eyebrow}>ویترین فروشگاه</span><h1>مدیریت محصولات</h1><p>مدل‌ها، مشخصات، قیمت و موجودی را از اینجا مدیریت کن.</p></div>
        <button onClick={openCreateModal} disabled={loading || !!loadError || bulkBusy || saving} className="btn-primary flex items-center gap-2 disabled:opacity-50">
          <Plus className="w-5 h-5" />
          محصول جدید
        </button>
      </div>

      {message && !modalOpen && (
        <div className={productStyles.productNotice} data-error={message.error}>
          <p role={message.error ? 'alert' : 'status'} aria-atomic="true">{message.text}</p>
          <button type="button" aria-label="بستن اعلان" onClick={() => setMessage(null)}><X size={17} aria-hidden="true" /></button>
        </div>
      )}

      {/* Search */}
      <div className={`${styles.searchPanel} ${productStyles.filters}`}>
        <input
          type="text"
          placeholder="جستجو با نام یا کد محصول..."
          aria-label="جستجو با نام یا کد محصول"
          className="input-field"
          value={searchQuery}
          disabled={bulkBusy}
          onChange={(e) => { if (!bulkBusyRef.current) setSearchQuery(e.target.value) }}
        />
        <EnhancedSelect aria-label="فیلتر دسته‌بندی محصولات" value={categoryFilter} disabled={bulkBusy} onChange={event => { if (!bulkBusyRef.current) setCategoryFilter(event.target.value) }}><option value="">همهٔ دسته‌بندی‌ها</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</EnhancedSelect>
        <EnhancedSelect aria-label="فیلتر وضعیت انتشار محصولات" value={statusFilter} disabled={bulkBusy} onChange={event => { if (!bulkBusyRef.current) setStatusFilter(event.target.value as ProductStatus | '') }}>
          <option value="">همهٔ وضعیت‌ها</option>
          {Object.entries(productStatusLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
        </EnhancedSelect>
      </div>

      <div className={productStyles.selectionBar}>
        <div><strong>{selectedIds.length.toLocaleString('fa-IR')} محصول انتخاب‌شده</strong><small>حداکثر ۲۰۰ محصول · {filtered.length.toLocaleString('fa-IR')} نتیجهٔ فیلتر{hiddenSelectedCount > 0 ? ` · ${hiddenSelectedCount.toLocaleString('fa-IR')} انتخاب خارج از فیلتر فعلی` : ''}</small></div>
        <div className={productStyles.selectionActions}>
          <button type="button" className="btn-outline" disabled={selectionLocked || !filteredPriced.length || filteredPriced.length > PRODUCT_PRICE_BULK_LIMIT} onClick={selectFiltered}>انتخاب همه نتایج فیلتر</button>
          <button type="button" className="btn-outline" disabled={selectionLocked || !selectedIds.length} onClick={() => { if (!bulkBusyRef.current && !savingRef.current) setSelectedIds([]) }}>پاک‌کردن انتخاب</button>
          <button type="button" className="btn-primary" aria-expanded={bulkOpen} aria-controls="product-price-bulk-panel" disabled={bulkBusy || saving || modalOpen || loading || !!loadError || !selectedIds.length} onClick={() => { if (!bulkBusyRef.current && !savingRef.current) setBulkOpen(previous => !previous) }}>ویرایش گروهی قیمت</button>
        </div>
      </div>
      {filteredPriced.length > PRODUCT_PRICE_BULK_LIMIT && <p className={productStyles.selectionHint}>برای انتخاب همهٔ نتایج، جستجو یا دسته‌بندی را به حداکثر ۲۰۰ محصول محدود کن.</p>}
      <div id="product-price-bulk-panel"><ProductPriceBulk open={bulkOpen} selectedIds={selectedIds} products={products.filter(hasPrice)} disabled={saving || modalOpen || !!loadError} onClose={() => setBulkOpen(false)} onRecovery={() => setBulkOpen(true)} onBusyChange={busy => { bulkBusyRef.current = busy; setBulkBusy(busy) }} onCompleted={() => { setLoading(true); setReloadKey(value => value + 1) }} /></div>

      {/* Products Table */}
      <div className={styles.tablePanel}>
        {loading ? (
          <div className="p-12 text-center text-mist">در حال بارگذاری...</div>
        ) : loadError ? (
          <div className="p-12 text-center"><p role="alert" className="text-red-700 mb-4">{loadError}</p><button className="btn-outline" onClick={() => { setLoading(true); setLoadError(''); setReloadKey((value) => value + 1) }}>تلاش دوباره</button></div>
        ) : (
          <div className={productStyles.productTableContainer}>
          <table className={productStyles.productTable} role="table" aria-label="فهرست محصولات">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader"><label className={productStyles.selectControl}>
                  <input type="checkbox" className={productStyles.selectionCheckbox} aria-label="انتخاب همه محصولات فیلترشده" checked={allFilteredSelected} disabled={selectionLocked || !filteredPriced.length || (!allFilteredSelected && filteredPriced.length > PRODUCT_PRICE_BULK_LIMIT)} onChange={event => { if (bulkBusyRef.current || savingRef.current || modalOpen) return; if (event.target.checked) selectFiltered(); else setSelectedIds(previous => previous.filter(id => !filteredPriced.some(product => product.id === id))) }} />
                  <span className={productStyles.mobileCellLabel} aria-hidden="true">انتخاب همهٔ محصولات فیلترشده</span>
                </label></th>
                <th scope="col" role="columnheader">نام محصول</th>
                <th scope="col" role="columnheader">دسته‌بندی</th>
                <th scope="col" role="columnheader">قیمت</th>
                <th scope="col" role="columnheader">موجودی</th>
                <th scope="col" role="columnheader">ویژه</th>
                <th scope="col" role="columnheader">عملیات</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {filtered.map((product) => {
                const status = productStatus(product)
                const pricing = hasPrice(product) ? productPricing(product) : null
                const statusAction = productStatusActions[nextProductStatus[status]]
                return (
                  <tr key={product.id} className={productStyles.productRow} role="row">
                    <td className={productStyles.selectCell} role="cell"><label className={productStyles.selectControl}>
                      <input type="checkbox" className={productStyles.selectionCheckbox} aria-label={`انتخاب ${product.name}، کد ${product.code}`} checked={selectedIds.includes(product.id)}
                        disabled={selectionLocked || !pricing || (!selectedIds.includes(product.id) && selectedIds.length >= PRODUCT_PRICE_BULK_LIMIT)}
                        title={pricing ? undefined : 'ابتدا قیمت محصول را ثبت کنید'} onChange={event => toggleProduct(product.id, event.target.checked)} />
                    </label></td>
                    <td className={productStyles.identityCell} role="cell">{product.name}
                      <small className={productStyles.productCode}>کد: <bdi dir="ltr">{product.code}</bdi></small>
                      <span className={productStyles.statusChip} data-status={status}>{productStatusLabels[status]}</span>
                    </td>
                    <td className={productStyles.categoryCell} role="cell">
                      <span className={productStyles.mobileCellLabel} aria-hidden="true">دسته‌بندی</span>
                      <span className={productStyles.categoryChip} title={product.category?.name}>{product.category?.name ?? 'بدون دسته‌بندی'}</span>
                    </td>
                    <td className={productStyles.priceCell} role="cell">
                      <span className={productStyles.mobileCellLabel} aria-hidden="true">قیمت</span>
                      <div className={productStyles.tablePrice}>
                        {pricing ? <>
                          {pricing.isDiscounted && <del>{formatPrice(pricing.originalPrice)} تومان</del>}
                          <span>{formatPrice(pricing.effectivePrice)} تومان</span>
                          {product.salePrice != null && <small>{discountStatus(product, pricing.isDiscounted)}</small>}
                        </> : <span className="text-mist">ثبت‌نشده</span>}
                      </div>
                    </td>
                    <td className={productStyles.stockCell} role="cell">
                      <span className={productStyles.mobileCellLabel} aria-hidden="true">موجودی</span>
                      {product.stock.toLocaleString('fa-IR')}{product.inventoryConfigured === false && <small className={productStyles.inventoryPending}>نیاز به تخصیص سایز و رنگ</small>}
                    </td>
                    <td className={productStyles.featuredCell} role="cell">
                      <span className={productStyles.mobileCellLabel} aria-hidden="true">ویژه</span>
                      {product.featured ? <span className="text-green-600 font-bold" aria-label="محصول ویژه">✓</span> : <span className="text-mist">—</span>}
                    </td>
                    <td className={productStyles.actionsCell} role="cell">
                      <div className={productStyles.productActions}>
                        <button type="button" className={productStyles.statusAction} aria-label={`${statusAction} ${product.name}`} disabled={selectionLocked} onClick={() => void changeProductStatus(product)}>{statusAction}</button>
                        {status === 'DRAFT' ? <Link href={`/admin/products/${encodeURIComponent(product.id)}/preview`} prefetch={false} className={productStyles.previewAction} aria-label={`پیش‌نمایش ${product.name}`}>
                          <Eye size={16} aria-hidden="true" /> پیش‌نمایش
                        </Link> : <Link href={`/products/${encodeURIComponent(product.slug)}`} className="p-2 hover:bg-fog rounded-2xl transition-colors" title="مشاهده در فروشگاه">
                          <Eye className="w-5 h-5 text-night" />
                        </Link>}
                        <button onClick={() => openEditModal(product)} disabled={bulkBusy || saving} className="p-2 hover:bg-fog rounded-2xl transition-colors" title="ویرایش">
                          <Pencil className="w-5 h-5 text-brand" />
                        </button>
                        <button onClick={() => handleDelete(product.id)} disabled={bulkBusy || saving} className="p-2 hover:bg-fog rounded-2xl transition-colors" title="حذف">
                          <Trash2 className="w-5 h-5 text-red-600" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {filtered.length === 0 && (
                <tr className={productStyles.emptyProductRow} role="row">
                  <td colSpan={7} className="px-6 py-8 text-center text-mist" role="cell">
                    محصولی پیدا نشد
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}
      </div>

      {/* Create/Edit Modal */}
      {modalOpen && (
        <div className={styles.dialogBackdrop}>
          <div className={`${styles.dialog} max-w-2xl`} role="dialog" aria-modal="true" aria-label={editingId ? 'ویرایش محصول' : 'محصول جدید'}>
            <div className={styles.dialogHeader}>
              <h2 className="text-xl font-bold">
                {editingId ? 'ویرایش محصول' : 'محصول جدید'}
              </h2>
              <button
                onClick={() => setModalOpen(false)}
                disabled={saving}
                aria-label="بستن فرم محصول"
                className="p-2 hover:bg-fog rounded-2xl transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {isDraft && <p className={productStyles.draftHint}>برای ذخیرهٔ پیش‌نویس، نام و کد کافی است. قیمت، دسته‌بندی و دست‌کم یک عکس را برای انتشار تکمیل کن.</p>}
              <div>
                <label htmlFor="product-name" className="block font-bold mb-2">نام محصول *</label>
                <input
                  id="product-name"
                  required
                  className="input-field"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="product-code" className="block font-bold mb-2">کد محصول *</label>
                <input
                  id="product-code"
                  name="code"
                  type="text"
                  required
                  disabled={saving}
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={64}
                  aria-describedby="product-code-help"
                  className="input-field"
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                />
                <p id="product-code-help" className={`${productStyles.hint} mt-1`}>کد باید یکتا باشد؛ مثل 00622 یا PANIK-622. حروف انگلیسی، اعداد، خط تیره، زیرخط و نقطه مجازند. اعداد فارسی هم پذیرفته می‌شوند و حروف انگلیسی با شکل بزرگ ذخیره می‌شوند.</p>
              </div>

              <div>
                <label className="block font-bold mb-2">توضیحات</label>
                <textarea
                  rows={3}
                  className="input-field"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="product-price" className="block font-bold mb-2">قیمت اصلی (تومان){isDraft ? '' : ' *'}</label>
                  <FormattedNumberInput
                    id="product-price"
                    required={!isDraft}
                    min={1}
                    max={2_147_483_647}
                    className="input-field"
                    value={form.price}
                    onValueChange={value => setForm(previous => ({ ...previous, price: value, ...(value === '' ? { salePrice: '', saleStartsAt: '', saleEndsAt: '' } : {}) }))}
                  />
                </div>
                <div>
                  <label htmlFor="product-category" className="block font-bold mb-2">دسته‌بندی{isDraft ? '' : ' *'}</label>
                  <EnhancedSelect
                    id="product-category"
                    required={!isDraft}
                    value={form.categoryId}
                    onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                  >
                    <option value="" disabled={!isDraft}>
                      {isDraft ? 'بدون دسته‌بندی' : 'انتخاب دسته‌بندی'}
                    </option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </EnhancedSelect>
                  <p className="text-xs text-mist mt-1">
                    به‌عنوان برچسب روی کارت محصول نمایش داده می‌شود
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="product-inventory-sizes" className="block font-bold mb-2">سایزها (با کاما جدا کنید)</label>
                  <input
                    id="product-inventory-sizes"
                    disabled={saving || stockConflict}
                    className="input-field"
                    dir="ltr"
                    value={form.sizes}
                    onChange={(e) => setForm({ ...form, sizes: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="product-inventory-colors" className="block font-bold mb-2">رنگها (با کاما جدا کنید)</label>
                  <input
                    id="product-inventory-colors"
                    disabled={saving || stockConflict}
                    className="input-field"
                    value={form.colors}
                    onChange={(e) => setForm({ ...form, colors: e.target.value })}
                  />
                </div>
              </div>

              <fieldset className={productStyles.inventory} disabled={saving || stockConflict}>
                <legend>موجودی هر سایز و رنگ</legend>
                <p className={productStyles.hint}>تعداد قابل فروش را برای هر ترکیب جداگانه وارد کن. ترکیب تازه از صفر شروع می‌شود؛ برای کالای بدون رنگ، رنگ‌ها را خالی بگذار.</p>
                {originalInventory && !originalInventory.configured && (originalInventory.legacyStock > 0 || !isDraft) && <div className={productStyles.allocationNotice}>
                  <strong>موجودی قبلی هنوز تفکیک نشده است.</strong>
                  <p>{formatPrice(originalInventory.legacyStock)} جفت موجودی قبلی باید بر اساس شمارش واقعی به سایز و رنگ تخصیص داده شود. این مقدار بین ردیف‌ها تقسیم نشده و تا تنظیم موجودی، محصول قابل خرید نیست.</p>
                  {!inventoryTouched && <button type="button" onClick={() => setInventoryTouched(true)}>فعال‌سازی موجودی تفکیکی</button>}
                </div>}
                {dimensions.error ? <p role="alert" className={productStyles.inventoryError}>{dimensions.error}</p> : dimensions.rows.length === 0 ? <p className={productStyles.empty}>برای تعریف ترکیب‌ها، حداقل یک سایز وارد کن.</p> : <div className={productStyles.inventoryScroll}>
                  <table className={productStyles.inventoryTable} aria-label="موجودی سایز و رنگ">
                    <thead><tr><th scope="col">سایز</th><th scope="col">رنگ</th><th scope="col">تعداد قابل فروش</th></tr></thead>
                    <tbody>{dimensions.rows.map(row => <tr key={row.key}>
                      <th scope="row">{row.size.toLocaleString('fa-IR')}</th><td>{row.color === '-' ? 'بدون رنگ' : row.color}</td>
                      <td><FormattedNumberInput required min={0} max={MAX_STOCK} aria-label={`موجودی سایز ${row.size.toLocaleString('fa-IR')}، رنگ ${row.color === '-' ? 'بدون رنگ' : row.color}`} data-variant-size={row.size} data-variant-color={row.color} value={form.variantStocks[row.key] ?? '0'} onValueChange={value => { setInventoryTouched(true); setForm(previous => ({ ...previous, variantStocks: { ...previous.variantStocks, [row.key]: value } })) }} /></td>
                    </tr>)}</tbody>
                  </table>
                </div>}
                <div className={productStyles.inventorySummary}><span>{dimensions.rows.length.toLocaleString('fa-IR')} ترکیب</span><strong>مجموع موجودی: {Number.isSafeInteger(inventoryTotal) && inventoryTotal >= 0 && inventoryTotal <= MAX_STOCK ? `${formatPrice(inventoryTotal)} جفت` : 'نیاز به اصلاح'}</strong></div>
              </fieldset>

              <fieldset className={productStyles.discount} disabled={saving}>
                <legend>تخفیف مستقیم محصول</legend>
                <p className={productStyles.hint}>قیمت نهاییِ بعد از تخفیف را وارد کن. با خالی گذاشتن این قیمت، محصول با قیمت اصلی فروخته می‌شود.</p>
                <div className={productStyles.discountGrid}>
                  <div><label htmlFor="product-sale-price">قیمت بعد از تخفیف (تومان)</label><FormattedNumberInput id="product-sale-price" className="input-field" min={1} max={2_147_483_647} disabled={!form.price} value={form.salePrice} placeholder="بدون تخفیف" onValueChange={value => setForm({ ...form, salePrice: value, ...(value === '' ? { saleStartsAt: '', saleEndsAt: '' } : {}) })} /></div>
                  <div><label htmlFor="product-sale-start">شروع تخفیف (اختیاری)</label><PersianDatePicker aria-label="شروع تخفیف" id="product-sale-start" includeTime disabled={!form.salePrice || saving} value={form.saleStartsAt} onChange={value => setForm({ ...form, saleStartsAt: value })} /></div>
                  <div><label htmlFor="product-sale-end">پایان تخفیف (اختیاری)</label><PersianDatePicker aria-label="پایان تخفیف" id="product-sale-end" includeTime disabled={!form.salePrice || saving} value={form.saleEndsAt} onChange={value => setForm({ ...form, saleEndsAt: value })} /></div>
                </div>
                <p className={productStyles.hint}>بدون زمان شروع، تخفیف بلافاصله فعال می‌شود؛ بدون زمان پایان، تا حذف آن ادامه دارد. ساعت‌ها مطابق منطقهٔ زمانی دستگاه شما هستند.</p>
                {form.salePrice && <button className={productStyles.clearDiscount} type="button" onClick={() => setForm({ ...form, salePrice: '', saleStartsAt: '', saleEndsAt: '' })}>حذف تخفیف محصول</button>}
              </fieldset>

              <fieldset className={productStyles.specifications} disabled={saving}>
                <legend>مشخصات کفش</legend>
                <p className={productStyles.hint}>اطلاعات دقیق این مدل را وارد کن. ترتیب ردیف‌ها، ترتیب نمایش مشخصات در صفحهٔ محصول است.</p>
                <div className={productStyles.presets} aria-label="افزودن مشخصه‌های پیشنهادی">
                  {specificationPresets.map((name) => <button key={name} type="button" disabled={form.specifications.length >= 30 || form.specifications.some((row) => specificationNameKey(row.name) === specificationNameKey(name))} onClick={() => addSpecification(name)}><Plus size={12} />{name}</button>)}
                </div>
                {form.specifications.length === 0 ? <p className={productStyles.empty}>هنوز مشخصه‌ای برای این مدل ثبت نشده.</p> : <div className={productStyles.rows}>
                  {form.specifications.map((row, index) => <div key={row.key} className={productStyles.row}>
                    <div>
                      <label htmlFor={'spec-name-' + row.key}>نام مشخصه {new Intl.NumberFormat('fa-IR').format(index + 1)}</label>
                      <input id={'spec-name-' + row.key} className="input-field" required maxLength={80} value={row.name} placeholder="مثلاً جنس رویه" onChange={(event) => updateSpecification(row.key, { name: event.target.value })} />
                    </div>
                    <div>
                      <label htmlFor={'spec-value-' + row.key}>مقدار مشخصه {new Intl.NumberFormat('fa-IR').format(index + 1)}</label>
                      <textarea id={'spec-value-' + row.key} rows={2} className="input-field" required maxLength={500} value={row.value} placeholder="اطلاعات همین مدل" onChange={(event) => updateSpecification(row.key, { value: event.target.value })} />
                    </div>
                    <div className={productStyles.actions}>
                      <button type="button" disabled={index === 0} aria-label={'بالا بردن مشخصه ' + (index + 1)} onClick={() => moveSpecification(index, -1)}><ArrowUp size={14} /></button>
                      <button type="button" disabled={index === form.specifications.length - 1} aria-label={'پایین بردن مشخصه ' + (index + 1)} onClick={() => moveSpecification(index, 1)}><ArrowDown size={14} /></button>
                      <button type="button" aria-label={'حذف مشخصه ' + (index + 1)} onClick={() => setForm((previous) => ({ ...previous, specifications: previous.specifications.filter((item) => item.key !== row.key) }))}><Trash2 size={14} /></button>
                    </div>
                  </div>)}
                </div>}
                <button className={productStyles.addRow} type="button" disabled={form.specifications.length >= 30} onClick={() => addSpecification()}><Plus size={15} />افزودن مشخصه</button>
                <p className={productStyles.hint}>{new Intl.NumberFormat('fa-IR').format(form.specifications.length)} از ۳۰ مشخصه</p>
              </fieldset>

              <MultiImageInput
                images={form.images}
                onChange={(imgs) => setForm((f) => ({ ...f, images: imgs }))}
              />


              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.featured}
                  onChange={(e) => setForm({ ...form, featured: e.target.checked })}
                  className="w-5 h-5 accent-brand"
                />
                <span className="font-medium">نمایش در محصولات ویژه صفحه اصلی</span>
              </label>

              <div className={isDraft ? productStyles.draftFooter : undefined}>
                {message && (
                  <div role={message.error ? 'alert' : 'status'} className={`px-4 py-3 rounded-2xl mb-3 ${message.error ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-green-50 border border-green-200 text-green-700'}`}>
                    {message.text}
                    {stockConflict && <button type="button" onClick={() => void refreshStock()} disabled={saving} className="btn-outline mt-3 block disabled:opacity-50">تازه‌سازی موجودی</button>}
                    {priceConflict && <button type="button" onClick={() => void refreshStock(true)} disabled={saving} className="btn-outline mt-3 block disabled:opacity-50">تازه‌سازی قیمت و تخفیف</button>}
                  </div>
                )}

                <div className="flex gap-3 pt-2">
                  <button type="submit" disabled={saving || stockConflict || priceConflict} className="btn-primary flex-1 disabled:opacity-50">
                    {saving ? 'در حال ذخیره...' : isDraft ? 'ذخیرهٔ پیش‌نویس' : 'ذخیره تغییرات'}
                  </button>
                  <button type="button" onClick={() => setModalOpen(false)} disabled={saving} className="btn-outline flex-1">انصراف</button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
