'use client'

import { SneakerIcon } from '@/components/ui/BrandIcons'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { ArrowLeft, Minus, Plus, RotateCcw, ShieldCheck, ShoppingBag, Star, Truck } from 'lucide-react'
import { useCart } from '@/lib/cart'
import { toast } from '@/lib/toast'
import { formatPrice } from '@/lib/utils'
import { productPricing } from '@/lib/pricing'
import styles from './commerce.module.css'
import engagement from './product-engagement.module.css'
import ProductReviews from './ProductReviews'
import ProductCard from './ProductCard'
import type { ComponentProps } from 'react'
import type { ProductVariant } from '@/types'

interface ApiProduct {
  status?: 'PUBLISHED'
  id: string
  name: string
  slug: string
  description: string
  price: number
  salePrice?: number | null
  saleStartsAt?: string | null
  saleEndsAt?: string | null
  images: string[]
  sizes: number[]
  colors: string[]
  stock: number
  inventoryConfigured?: boolean
  variants?: ProductVariant[]
  specifications?: { name: string; value: string }[]
  ratingAverage?: number
  ratingCount?: number
  category: { name: string }
}

interface ArchivedProduct {
  status: 'ARCHIVED'
  id: string
  name: string
  categoryId: string | null
}

type RelatedProduct = ComponentProps<typeof ProductCard>['product']
type CatalogItem = Omit<RelatedProduct, 'category' | 'image'> & { images: string[]; category: { name: string } }

export type DraftPreviewProduct = Omit<ApiProduct, 'status' | 'price' | 'category' | 'stock'> & {
  status: 'DRAFT'
  price: number | null
  category: { name: string } | null
}

type ProductDetailProps =
  | { slug: string; preview?: never }
  | { slug?: never; preview: { product: DraftPreviewProduct; now: number } }

function initialVariant(product: Pick<ApiProduct, 'inventoryConfigured' | 'variants'>) {
  const available = product.inventoryConfigured === true ? (product.variants ?? []).filter(variant => variant.isActive && variant.stock > 0) : []
  return available.find(variant => variant.size === 42) ?? available[0]
}

export default function ProductDetail({ slug, preview }: ProductDetailProps) {
  const [fetchedProduct, setProduct] = useState<ApiProduct | ArchivedProduct | null>(null)
  const product = preview?.product ?? fetchedProduct
  const [related, setRelated] = useState<{ archivedId: string; products: RelatedProduct[] } | null>(null)
  const [loadedSlug, setLoadedSlug] = useState<string | null>(null)
  const loading = !preview && loadedSlug !== slug
  const [selectedSize, setSelectedSize] = useState<number | null>(() => preview ? initialVariant(preview.product)?.size ?? null : null)
  const [activeColor, setActiveColor] = useState(() => preview ? initialVariant(preview.product)?.color ?? '' : '')
  const [quantity, setQuantity] = useState(1)
  const [activeImage, setActiveImage] = useState(0)
  const [pricingNow, setPricingNow] = useState(() => preview?.now ?? Date.now())
  const addItem = useCart((state) => preview ? null : state.addItem)
  const cartItems = useCart((state) => preview ? null : state.items) ?? []
  const archived = product?.status === 'ARCHIVED' ? product : null
  const archivedId = archived?.id
  const archivedCategoryId = archived?.categoryId
  const displayProduct = product && product.status !== 'ARCHIVED' ? product : null
  const syncRating = useCallback(({ average, count }: { average: number; count: number }) => {
    setProduct((current) => current && current.status !== 'ARCHIVED' ? { ...current, ratingAverage: average, ratingCount: count } : current)
  }, [])

  useEffect(() => {
    if (slug === undefined) return
    const controller = new AbortController()
    fetch(`/api/products/${encodeURIComponent(slug)}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error('not found')
        return res.json()
      })
      .then((data: ApiProduct | ArchivedProduct | { status: 'DRAFT' }) => {
        if (controller.signal.aborted) return
        if (data.status === 'DRAFT') throw new Error('not found')
        setProduct(data)
        if (data.status === 'ARCHIVED') return
        setPricingNow(Date.now())
        setQuantity(1)
        setActiveImage(0)
        const initial = initialVariant(data)
        setSelectedSize(initial?.size ?? null)
        setActiveColor(initial?.color ?? '')
      })
      .catch(() => { if (!controller.signal.aborted) setProduct(null) })
      .finally(() => { if (!controller.signal.aborted) setLoadedSlug(slug) })
    return () => controller.abort()
  }, [slug])

  useEffect(() => {
    if (loading || !archivedId || !archivedCategoryId) return
    const controller = new AbortController()
    const params = new URLSearchParams({ cat: archivedCategoryId, stock: '1' })
    fetch(`/api/catalog/products?${params}`, { signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<{ items: CatalogItem[] }> : null)
      .then((data) => {
        if (controller.signal.aborted || !Array.isArray(data?.items)) return
        const products = data.items.slice(0, 3).map((item) => ({
          ...item, category: item.category.name, image: item.images[0] ?? '',
        }))
        setRelated({ archivedId, products })
      })
      .catch(() => { /* The category link is available even when recommendations cannot load. */ })
    return () => controller.abort()
  }, [archivedId, archivedCategoryId, loading])

  useEffect(() => {
    const now = Date.now()
    const next = [displayProduct?.saleStartsAt, displayProduct?.saleEndsAt].map(value => value ? Date.parse(value) : NaN).filter(value => Number.isFinite(value) && value > pricingNow)
    if (!next.length) return
    const timer = setTimeout(() => setPricingNow(Date.now()), Math.max(0, Math.min(Math.min(...next) - now + 20, 2_147_483_647)))
    return () => clearTimeout(timer)
  }, [displayProduct, pricingNow])

  if (loading) {
    return <div className={styles.page} aria-busy="true" aria-label="در حال بارگذاری محصول"><div className={styles.detailGrid}>
      <div className={styles.skeleton}><div className={styles.skeletonPhoto} /></div>
      <div className={styles.detailInfo}>{[0, 1, 2, 3, 4].map((i) => <div key={i} className={styles.skeletonText} />)}</div>
    </div></div>
  }

  if (!product) {
    return <div className={styles.page}><div className={styles.empty}>
      <span className={styles.emptyIcon}><SneakerIcon size={36} /></span>
      <h1>این مدل رو پیدا نکردیم.</h1><p>مدل‌های دیگهٔ ویترین منتظر انتخاب تو هستند.</p>
      <Link href="/products" className="btn-primary">مشاهدهٔ محصولات <ArrowLeft size={18} /></Link>
    </div></div>
  }

  if (product.status === 'ARCHIVED') {
    const products = related?.archivedId === product.id ? related.products : []
    const categoryHref = product.categoryId ? `/products?cat=${encodeURIComponent(product.categoryId)}` : '/products'
    return <div className={styles.page}>
      <div className={styles.empty}>
        <span className={styles.emptyIcon}><SneakerIcon size={36} /></span>
        <h1>{product.name}</h1><p>این مدل دیگر عرضه نمی‌شود.</p>
        <Link href={categoryHref} className="btn-primary">دیدن مدل‌های این مجموعه <ArrowLeft size={18} /></Link>
      </div>
      {products.length > 0 && <section className={engagement.engagementSection} aria-labelledby="product-alternatives-title">
        <header className={engagement.sectionHeading}><h2 id="product-alternatives-title">مدل‌های مشابه موجود</h2></header>
        <div className={engagement.alternatives}>{products.map((model) => <ProductCard key={model.id} product={model} />)}</div>
      </section>}
    </div>
  }

  const variants = product.inventoryConfigured === true ? (product.variants ?? []).filter(variant => variant.isActive) : []
  const inCart = (variant: ProductVariant) => cartItems.filter(item => item.productId === product.id && item.size === variant.size && item.color === variant.color).reduce((sum, item) => sum + item.quantity, 0)
  const remaining = (variant: ProductVariant) => Math.max(0, variant.stock - inCart(variant))
  const selectedVariant = variants.find(variant => variant.size === selectedSize && variant.color === activeColor)
  const availableQuantity = selectedVariant ? remaining(selectedVariant) : 0
  const purchaseQuantity = Math.min(quantity, availableQuantity)
  const outOfStock = !variants.some(variant => variant.stock > 0)
  const sizes = [...new Set([...(product.sizes ?? []), ...variants.map(variant => variant.size)])].sort((a, b) => a - b)
  const colors = [...new Set([...(product.colors ?? []), ...variants.map(variant => variant.color)])]
  const chooseSize = (size: number) => {
    const compatible = variants.filter(variant => variant.size === size && remaining(variant) > 0)
    if (!compatible.length) return
    setSelectedSize(size)
    setActiveColor((compatible.find(variant => variant.color === activeColor) ?? compatible[0]).color)
    setQuantity(1)
  }
  const mainImage = product.images[activeImage] ?? product.images[0]
  const pricing = product.price === null ? null : productPricing({ ...product, price: product.price }, new Date(pricingNow))
  const handleAddToCart = () => {
    if (!addItem || product.price === null || !selectedVariant || availableQuantity < 1 || purchaseQuantity < 1) return
    const currentPricing = productPricing({ ...product, price: product.price })
    addItem({ productId: product.id, name: product.name, price: currentPricing.effectivePrice, originalPrice: currentPricing.originalPrice, image: product.images[0], size: selectedVariant.size, color: selectedVariant.color, variantId: selectedVariant.id, quantity: purchaseQuantity })
    toast('محصول به سبد خرید اضافه شد', product.name)
  }

  return <div className={preview ? `${styles.page} ${styles.previewPage}` : styles.page}>
    {preview ? <div className={styles.previewNotice}>
      <div><strong>پیش‌نمایش پیش‌نویس</strong><p>نمایش محصول برای ادمین پیش از انتشار</p></div>
      <Link href="/admin/products" className="btn-outline"><ArrowLeft size={16} aria-hidden="true" />بازگشت به محصولات</Link>
    </div> : <nav className={styles.breadcrumb} aria-label="مسیر صفحه">
      <Link href="/">خانه</Link><span>/</span><Link href="/products">محصولات</Link><span>/</span><span>{product.name}</span>
    </nav>}
    <div className={styles.detailGrid}>
      <div className={styles.gallery} data-reveal>
        <div className={styles.mainImage}>
          {mainImage ? <Image src={mainImage} alt={product.name} fill sizes="(max-width: 900px) 95vw, 48vw" unoptimized={mainImage.startsWith('http')} /> : <span className={styles.placeholder}><SneakerIcon size={75} /></span>}
        </div>
        {product.images.length > 1 && <div className={styles.thumbnails}>
          {product.images.map((src, i) => <button key={i} onClick={() => setActiveImage(i)} aria-label={`نمایش تصویر ${formatPrice(i + 1)}`} aria-pressed={activeImage === i} className={`${styles.thumbnail} ${activeImage === i ? styles.thumbnailActive : ''}`}>
            <Image src={src} alt="" fill sizes="120px" unoptimized={src.startsWith('http')} />
          </button>)}
        </div>}
      </div>
      <div className={styles.detailInfo}>
        <span className={styles.detailCategory}>{product.category?.name ?? (preview ? 'بدون دسته‌بندی' : '')}</span>
        <h1>{product.name}</h1>
        {!preview && <a href="#product-reviews" className={engagement.detailRating}>
          <Star size={16} aria-hidden="true" />
          {(product.ratingCount ?? 0) > 0 ? <><strong>{new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(product.ratingAverage ?? 0)}</strong><span>از ۵ · {formatPrice(product.ratingCount ?? 0)} امتیاز</span></> : <span>اولین امتیاز را ثبت کن</span>}
        </a>}
        <div className={styles.detailPrice}>
          {pricing ? <div className={styles.priceStack}>
            {pricing.isDiscounted && <div className={styles.saleLine}><del className={styles.originalPrice}>{formatPrice(pricing.originalPrice)} تومان</del><span className={styles.salePill}>{pricing.discountPercent ? `${formatPrice(pricing.discountPercent)}٪ تخفیف` : 'تخفیف ویژه'}</span></div>}
            <p className={styles.price}>{formatPrice(pricing.effectivePrice)} <small>تومان</small></p>
          </div> : <p className={styles.previewMissing}>قیمت ثبت نشده</p>}
          <span className={styles.stock} aria-live="polite">{preview && !product.inventoryConfigured ? 'موجودی ثبت نشده' : outOfStock ? 'فعلاً ناموجود' : selectedVariant ? `${formatPrice(selectedVariant.stock)} جفت از سایز ${formatPrice(selectedVariant.size)}، رنگ ${selectedVariant.color}` : 'رنگ و سایز را انتخاب کن'}</span>
        </div>
        {product.description && <p className={styles.description}>{product.description}</p>}
        {sizes.length > 0 && <div className={styles.options}>
          <h2>سایزت رو انتخاب کن</h2>
          <div className={styles.choices}>{sizes.map((size) => <button key={size} disabled={!variants.some(variant => variant.size === size && remaining(variant) > 0)} onClick={() => chooseSize(size)} aria-pressed={selectedSize === size} className={`${styles.choice} ${selectedSize === size ? styles.choiceActive : ''}`}>{formatPrice(size)}</button>)}</div>
        </div>}
        {colors.length > 0 && <div className={styles.options}>
          <h2>رنگ دلخواهت</h2>
          <div className={styles.choices}>{colors.map((color) => <button key={color} disabled={!variants.some(variant => variant.size === selectedSize && variant.color === color && remaining(variant) > 0)} onClick={() => { setActiveColor(color); setQuantity(1) }} aria-pressed={activeColor === color} className={`${styles.choice} ${activeColor === color ? styles.choiceActive : ''}`}>{color}</button>)}</div>
        </div>}
        {!preview && <><div className={styles.purchase}>
          <div className={styles.quantity}>
            <button onClick={() => setQuantity(Math.max(1, purchaseQuantity - 1))} disabled={availableQuantity < 1 || purchaseQuantity <= 1} aria-label="کاهش تعداد"><Minus size={15} /></button>
            <span aria-live="polite">{formatPrice(Math.max(1, purchaseQuantity))}</span>
            <button onClick={() => setQuantity(Math.min(availableQuantity, purchaseQuantity + 1))} disabled={availableQuantity < 1 || purchaseQuantity >= availableQuantity} aria-label="افزایش تعداد"><Plus size={15} /></button>
          </div>
          <button onClick={handleAddToCart} disabled={availableQuantity < 1} className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"><ShoppingBag size={18} />{outOfStock ? 'فعلاً ناموجود' : availableQuantity < 1 ? 'این انتخاب در دسترس نیست' : 'افزودن به سبد خرید'}</button>
        </div>
        {selectedVariant && inCart(selectedVariant) > 0 && <p className="text-mist text-xs mt-3">{formatPrice(inCart(selectedVariant))} جفت از این رنگ و سایز در سبدت هست؛ {formatPrice(availableQuantity)} جفت دیگر می‌توانی اضافه کنی.</p>}
        {!outOfStock && availableQuantity > 0 && purchaseQuantity >= availableQuantity && <p className="text-mist text-xs mt-3">بیشتر از این مقدار از رنگ و سایز انتخابی موجود نیست</p>}
        <Link href="/cart" className={styles.cartLink}>مشاهدهٔ سبد خرید <ArrowLeft size={16} /></Link>
        </>}
        <div className={styles.perks}>
          <span><RotateCcw />۷ روز ضمانت بازگشت</span>
          <span><ShieldCheck />ضمانت اصالت کالا</span>
          <span><Truck />ارسال در ۴۸ ساعت</span>
        </div>
      </div>
    </div>
    {product.specifications && product.specifications.length > 0 && <section className={engagement.engagementSection} aria-labelledby="product-specifications-title">
      <header className={engagement.sectionHeading}><div><span className={engagement.eyebrow}>جزئیات این مدل</span><h2 id="product-specifications-title">مشخصات کفش</h2></div></header>
      <table className={engagement.specifications} aria-labelledby="product-specifications-title"><tbody>
        {product.specifications.map((specification, index) => <tr key={`${specification.name}-${index}`}><th scope="row">{specification.name}</th><td>{specification.value}</td></tr>)}
      </tbody></table>
    </section>}
    {!preview && <ProductReviews key={product.id} productId={product.id} slug={product.slug} initialAverage={product.ratingAverage} initialCount={product.ratingCount} onSummaryChange={syncRating} />}
  </div>
}
