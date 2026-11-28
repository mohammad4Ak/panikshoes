import { SneakerIcon } from '@/components/ui/BrandIcons'
import Image from 'next/image'
import Link from 'next/link'
import { connection } from 'next/server'
import { ArrowLeft, ArrowUpLeft, SlidersHorizontal } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { productPricing } from '@/lib/pricing'
import { expireUnpaidOrders, methodAvailability } from '@/lib/payments'
import { HomeBanner, HomeSelectionGuide, HomePurchaseInfo } from '@/components/shop/HomeContent'
import { getSiteSettings } from '@/lib/site-settings'
import { resolveHomeHeroSlides } from '@/lib/home-hero'
import { readHomeBestsellers } from '@/lib/public-catalog'
import HomeHeroCarousel from '@/components/shop/HomeHeroCarousel'
import ProductCard from '@/components/shop/ProductCard'
import styles from './home.module.css'

const numbers = new Intl.NumberFormat('fa-IR')
const categoryNotes: Record<string, string> = {
  sneaker: 'ریتم هر روزت', formal: 'استایلِ قرارهای خاص',
  waterproofs: 'بزن به دل طبیعت', hiking: 'یک قدم بالاتر',
}
const productHref = (slug: string) => `/products/${encodeURIComponent(slug)}`

export default async function HomePage() {
  // Prices and low-stock labels must reflect the current catalog after deployment.
  await connection()
  await expireUnpaidOrders()
  const [products, heroProduct, categories, settings, shippingMethods, paymentCandidates, bestsellers] = await Promise.all([
    prisma.product.findMany({
      where: { status: 'PUBLISHED', inventoryConfigured: true, stock: { gt: 0 } }, include: { category: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 4,
    }),
    prisma.product.findFirst({
      where: { status: 'PUBLISHED', inventoryConfigured: true, stock: { gt: 0 }, category: { slug: 'sneaker' }, NOT: { images: { isEmpty: true } } },
      include: { category: { select: { name: true } } },
      orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    }),
    prisma.category.findMany({
      include: {
        _count: { select: { products: { where: { status: 'PUBLISHED' } } } },
        products: { where: { status: 'PUBLISHED' }, select: { images: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'asc' },
    }),
    getSiteSettings(),
    prisma.shippingMethod.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { name: true, description: true },
    }),
    prisma.paymentMethod.findMany({
      where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, cardNumber: true, cardholderName: true },
    }),
    readHomeBestsellers(),
  ])
  const bestsellerPricingAt = Date.parse(bestsellers.pricedAt)
  const paymentMethods = paymentCandidates.filter((method) => methodAvailability(method).available)
    .map(({ id, name }) => ({ id, name }))
  const categoryHref = (slug: string) => {
    const category = categories.find((item) => item.slug === slug)
    return category ? `/products?cat=${encodeURIComponent(category.id)}` : '/products'
  }
  const selectedHeroProducts = settings.homeHeroProductIds.length ? await prisma.product.findMany({
    where: { status: 'PUBLISHED', id: { in: settings.homeHeroProductIds } }, include: { category: { select: { name: true } } },
  }) : []
  const heroSlides = resolveHomeHeroSlides(settings.homeHeroProductIds, selectedHeroProducts,
    heroProduct?.images[0]?.trim() ? heroProduct : products.find((product) => product.images[0]?.trim()), settings.storeName)

  return (
    <div className={`${styles.home} home-page`}>
      <div className={styles.container}>
        <section className={styles.hero} aria-labelledby="home-title">
          <div className={styles.heroCopy} data-reveal>
            <p className={styles.eyebrow}><span /> حرکت، به سبک خودت</p>
            <h1 id="home-title">یه قدم جلوتر،<br /><span>یه حس بهتر.</span></h1>
            <p className={styles.heroDescription}>از کتونیِ هر روزت تا همراهِ ماجراجویی‌هات؛<br />جفت بعدی‌ات اینجاست.</p>
            <div className={styles.heroActions}>
              <Link className={styles.primaryLink} href={categoryHref('sneaker')} data-motion="action">کتونی‌ها رو ببین <ArrowLeft size={20} /></Link>
              <Link className={styles.secondaryLink} href="/products" data-motion="action">همهٔ محصولات <ArrowUpLeft size={18} /></Link>
            </div>
            <div className={styles.heroNote}><SneakerIcon size={19} /><span>برای روزهایی که قرار نیست یک‌جا بمانی.</span></div>
          </div>
          <div className={styles.heroVisual} data-reveal data-reveal-delay="1">
            {heroSlides.length ? <HomeHeroCarousel products={heroSlides} intervalSeconds={settings.homeHeroIntervalSeconds} />
              : <div className={styles.heroFallback}><SneakerIcon size={90} /><span>جفت تازه، مسیر تازه</span></div>}
          </div>
        </section>

        {categories.length > 0 && <section className={styles.categorySection} aria-labelledby="collections-title">
          <div className={styles.categoryHeading} data-reveal><h2 id="collections-title">حال‌وهوای امروزت چیه؟</h2><span>از اینجا شروع کن</span></div>
          <div className={styles.categories}>
            {categories.map((category, index) => {
              const src = category.image || category.products[0]?.images[0]
              return <Link key={category.id} href={`/products?cat=${encodeURIComponent(category.id)}`} className={`${styles.category} ${styles[`categoryTone${index % 4}`]}`} data-reveal data-reveal-delay={index % 4}>
                <div className={styles.categoryImage}>{src ? <Image src={src} alt="" fill sizes="90px" unoptimized={src.startsWith('http')} /> : <SneakerIcon size={30} />}</div>
                <div><h3>{category.name}</h3><p>{categoryNotes[category.slug] ?? `${numbers.format(category._count.products)} مدل برای انتخاب`}</p></div>
                <ArrowUpLeft className={styles.categoryArrow} size={19} />
              </Link>
            })}
          </div>
        </section>}

        <HomeBanner settings={settings} />

        <section className={styles.productSection} aria-labelledby="selection-title">
          <div className={styles.sectionHeading} data-reveal>
            <div><p className={styles.sectionLabel}><span /> تازه رسیده‌ها</p><h2 id="selection-title">جفت بعدیت کدومه؟</h2></div>
            <Link className={styles.allLink} href="/products?stock=1" data-motion="action">همهٔ مدل‌های موجود <ArrowLeft size={18} /></Link>
          </div>
          {products.length ? <div className={styles.products}>
            {products.map((product, index) => {
              if (product.price === null || !product.category) return null
              const pricing = productPricing({ ...product, price: product.price })
              return <Link key={product.id} href={productHref(product.slug)} className={styles.product} data-reveal data-reveal-delay={index % 4}>
              <div className={styles.productPhoto}>
                {product.images[0] ? <Image src={product.images[0]} alt={product.name} fill sizes="(max-width: 700px) 50vw, 25vw" unoptimized={product.images[0].startsWith('http')} /> : <SneakerIcon className={styles.productPlaceholder} size={50} />}
                <span className={styles.productTag}>{product.category.name}</span>
                {product.stock === 1 && <span className={styles.lastPair}>آخرین جفت</span>}
                {pricing.isDiscounted && <span className={styles.discountTag}>{pricing.discountPercent ? `${numbers.format(pricing.discountPercent)}٪ تخفیف` : 'تخفیف ویژه'}</span>}
              </div>
              <div className={styles.productInfo}>
                <p className={styles.productSizes}>{product.sizes.length ? `سایز ${product.sizes.map((size) => numbers.format(size)).join('، ')}` : 'مشاهدهٔ مشخصات'}</p>
                <h3>{product.name}</h3>
                <div className={styles.productBottom}><div className={styles.priceStack}>{pricing.isDiscounted && <del className={styles.originalPrice}>{numbers.format(pricing.originalPrice)} تومان</del>}<p className={styles.price}>{numbers.format(pricing.effectivePrice)} <span>تومان</span></p></div><span className={styles.productArrow}><ArrowUpLeft size={20} /></span></div>
              </div>
            </Link>})}
          </div> : <p className={styles.empty}>مدل‌های تازه به‌زودی به ویترین اضافه می‌شوند.</p>}
        </section>

        <HomeSelectionGuide categories={categories} />

        {bestsellers.items.length > 0 && <section className={styles.productSection} aria-labelledby="home-bestsellers-title">
          <div className={styles.sectionHeading} data-reveal>
            <h2 id="home-bestsellers-title">پرفروش‌های پانیک</h2>
            <Link className={styles.allLink} href="/products?sort=bestselling&stock=1" data-motion="action">دیدن پرفروش‌ها <ArrowLeft size={18} aria-hidden="true" /></Link>
          </div>
          <div className={`${styles.products} ${styles.bestsellerProducts}`}>
            {bestsellers.items.map(({ images, category, ...product }) => (
              <ProductCard key={product.id} product={{ ...product, image: images[0] ?? '', category: category.name }} pricingAt={bestsellerPricingAt} />
            ))}
          </div>
        </section>}

        <section className={styles.edits} aria-label="مجموعه‌های پیشنهادی">
          <Link href={categoryHref('sneaker')} className={styles.cityEdit} data-reveal>
            <Image className={styles.editImage} src="/uploads/panik-everyday-collection-20261015.webp" alt="کتانی زنانه پانیک مدل سلین در فضایی گرم با رنگ‌های کرم و عسلی" fill sizes="(max-width: 700px) 100vw, 50vw" />
            <div className={styles.editCopy}>
              <span className={styles.editLabel}>استایل روزمره</span>
              <h2>هر روز،<br />به سبک تو.</h2>
              <span className={styles.editAction}><span>دیدن کتانی‌ها</span><ArrowLeft size={18} /></span>
            </div>
          </Link>
          <Link href={categoryHref('formal')} className={styles.outdoorEdit} data-reveal data-reveal-delay="1">
            <Image className={styles.editImage} src="/uploads/panik-occasion-collection-20261015.webp" alt="کفش مجلسی مشکی کمربندی پانیک در فضایی تیره و گرم" fill sizes="(max-width: 700px) 100vw, 50vw" />
            <div className={styles.editCopy}>
              <span className={styles.editLabel}>برای لحظه‌های خاص</span>
              <h2>یک انتخاب،<br />تمامِ استایل.</h2>
              <span className={styles.editAction}><span>مدل‌های مجلسی</span><ArrowLeft size={18} /></span>
            </div>
          </Link>
        </section>

        <HomePurchaseInfo shippingMethods={shippingMethods} paymentMethods={paymentMethods} storeName={settings.storeName} />

        <section className={styles.help} aria-labelledby="help-title" data-reveal>
          <span className={styles.helpIcon}><SlidersHorizontal size={26} /></span>
          <div><h2 id="help-title">بین چند مدل موندی؟</h2><p>برای انتخاب مدل و سایز مناسب، روی راهنمایی ما حساب کن.</p></div>
          <Link href="/contact" className={styles.allLink} data-motion="action">با ما در تماس باش <ArrowUpLeft size={20} /></Link>
        </section>
      </div>
    </div>
  )
}
