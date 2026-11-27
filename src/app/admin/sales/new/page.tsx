'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUpLeft, CheckCircle2, FileDown, Package, Plus, Search, Trash2 } from 'lucide-react'
import EnhancedSelect from '@/components/ui/EnhancedSelect'
import FormattedNumberInput from '@/components/ui/FormattedNumberInput'
import { isValidCustomerPhone, isValidPostalCode, normalizePhone, normalizePostalCode } from '@/lib/customer-contact'
import {
  MANUAL_PAYMENT_LABELS, SALES_CHANNEL_LABELS,
  type ManualPaymentMethod, type ManualSalesChannel,
} from '@/lib/sales-channel'
import { formatPrice } from '@/lib/utils'
import styles from '../sales.module.css'

interface Variant {
  size: number
  color: string
  stock: number
}

interface Product {
  id: string
  code: string
  name: string
  price: number
  variants: Variant[]
}

interface SaleLine {
  id: number
  product: Product
  variantKey: string
  quantity: string
  unitPrice: string
}

interface SaleDetails {
  channel: ManualSalesChannel
  platform: string
  paymentMethod: ManualPaymentMethod | ''
  fulfillment: 'DELIVERED' | 'PROCESSING'
  recipientName: string
  phone: string
  postalCode: string
  address: string
  shippingCost: string
}

interface SaleResult {
  id: string
  invoiceId: number
  total: number
}

interface StockChange extends Variant {
  productId: string
}

const channels: ManualSalesChannel[] = ['IN_PERSON', 'INSTAGRAM', 'OTHER_PLATFORM']
const paymentMethods = Object.keys(MANUAL_PAYMENT_LABELS) as ManualPaymentMethod[]
const maxMoney = 2_147_483_647
const maxLines = 50
const initialDetails: SaleDetails = {
  channel: 'IN_PERSON', platform: '', paymentMethod: '',
  fulfillment: 'DELIVERED', recipientName: '', phone: '', postalCode: '', address: '',
  shippingCost: '',
}

function variantKey(variant: Variant) {
  return JSON.stringify([variant.size, variant.color])
}

function createRequestKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // getRandomValues also works when testing the admin panel over local HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function availableVariants(product: Product, lines: SaleLine[], ownLine?: number) {
  const usedKeys = new Set(lines.filter(line => line.product.id === product.id && line.id !== ownLine).map(line => line.variantKey))
  return product.variants.filter(variant => variant.stock > 0 && !usedKeys.has(variantKey(variant)))
}

function stockChanges(input: unknown): StockChange[] {
  if (!Array.isArray(input)) return []
  return input.flatMap(row => {
    if (typeof row?.productId !== 'string' || !Number.isSafeInteger(row?.size) ||
      typeof row?.color !== 'string' || !Number.isSafeInteger(row?.availableQuantity) || row.availableQuantity < 0) return []
    return [{ productId: row.productId, size: row.size, color: row.color, stock: row.availableQuantity }]
  })
}

function LineEditor({ line, lines, change, remove }: {
  line: SaleLine
  lines: SaleLine[]
  change: (patch: Partial<Pick<SaleLine, 'variantKey' | 'quantity' | 'unitPrice'>>) => void
  remove: () => void
}) {
  const selected = line.product.variants.find(variant => variantKey(variant) === line.variantKey)
  const available = availableVariants(line.product, lines, line.id)
  const lineTotal = Number(line.quantity) * Number(line.unitPrice)
  return (
    <li className={styles.line}>
      <div className={styles.lineHeading}>
        <div><h3>{line.product.name}</h3><bdi className={styles.productCode}>{line.product.code}</bdi></div>
        <button type="button" className={styles.remove} onClick={remove} aria-label={'حذف ' + line.product.name}>
          <Trash2 size={17} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.lineFields}>
        <div className={styles.field}>
          <label htmlFor={'sale-variant-' + line.id}>رنگ و سایز</label>
          <EnhancedSelect id={'sale-variant-' + line.id} required value={line.variantKey}
            onChange={event => change({ variantKey: event.target.value })}>
            <option value="" disabled>انتخاب رنگ و سایز</option>
            {line.variantKey && (!selected || selected.stock === 0) && (
              <option value={line.variantKey} disabled>ترکیب انتخاب‌شده ناموجود است</option>
            )}
            {available.map(variant => (
              <option key={variantKey(variant)} value={variantKey(variant)}>
                {variant.color === '-' ? 'بدون رنگ' : variant.color} · سایز {formatPrice(variant.size)}
              </option>
            ))}
          </EnhancedSelect>
        </div>
        <label className={styles.field}>تعداد
          <FormattedNumberInput required min={1} max={selected?.stock ?? maxMoney} value={line.quantity}
            onValueChange={quantity => change({ quantity })} />
        </label>
        <label className={styles.field}><span>قیمت نهایی هر جفت <span className={styles.unit}>(تومان)</span></span>
          <FormattedNumberInput required min={1} max={maxMoney} value={line.unitPrice}
            onValueChange={unitPrice => change({ unitPrice })} />
        </label>
      </div>
      <div className={styles.lineFooter}>
        <span>{selected ? 'موجودی ' + formatPrice(selected.stock) + ' جفت' : 'رنگ و سایز را انتخاب کنید'}</span>
        <strong>{Number.isSafeInteger(lineTotal) && lineTotal <= maxMoney ? formatPrice(lineTotal) + ' تومان' : '—'}</strong>
      </div>
    </li>
  )
}

export default function ManualSalesPage() {
  const [details, setDetails] = useState(initialDetails)
  const [lines, setLines] = useState<SaleLine[]>([])
  const [query, setQuery] = useState('')
  const [searchVersion, setSearchVersion] = useState(0)
  const [search, setSearch] = useState<{ query: string, version: number, products?: Product[], error?: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [needsRetry, setNeedsRetry] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<SaleResult | null>(null)
  const nextLine = useRef(0)
  const searchInput = useRef<HTMLInputElement>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const pending = useRef<{ payload: string, key: string } | null>(null)
  const request = useRef<AbortController | null>(null)
  const term = query.trim()
  const activeSearch = search?.query === term && search.version === searchVersion ? search : null
  const shipping = details.fulfillment === 'PROCESSING'
  const subtotal = lines.reduce((total, line) => total + Number(line.unitPrice) * Number(line.quantity), 0)
  const total = subtotal + Number(details.shippingCost)
  const validTotal = Number.isSafeInteger(total) && total <= maxMoney

  useEffect(() => {
    if (term.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: term })
        const response = await fetch('/api/admin/sales?' + params, { cache: 'no-store', signal: controller.signal })
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.products)) {
          throw new Error(typeof data?.error === 'string' ? data.error : 'جستجوی محصول انجام نشد.')
        }
        if (!controller.signal.aborted) setSearch({ query: term, version: searchVersion, products: data.products })
      } catch (cause) {
        if (!controller.signal.aborted) {
          setSearch({
            query: term, version: searchVersion,
            error: cause instanceof Error && cause.name !== 'TypeError' ? cause.message : 'ارتباط با سرور برقرار نشد.',
          })
        }
      }
    }, 250)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [term, searchVersion])

  useEffect(() => () => request.current?.abort(), [])

  function updateDetails<K extends keyof SaleDetails>(key: K, value: SaleDetails[K]) {
    setDetails(current => ({ ...current, [key]: value }))
  }

  function updateQuery(value: string) {
    if (value.trim() !== term) setSearch(null)
    setQuery(value)
  }

  function addProduct(product: Product) {
    if (lines.length >= maxLines) return
    const unfinished = lines.find(line => line.product.id === product.id && !line.variantKey)
    if (unfinished) {
      updateQuery('')
      document.getElementById('sale-variant-' + unfinished.id)?.focus()
      return
    }
    const available = availableVariants(product, lines)
    if (available.length === 0) return
    const id = ++nextLine.current
    setLines(current => [...current.map(line => line.product.id === product.id ? { ...line, product } : line), {
      id, product, variantKey: available.length === 1 ? variantKey(available[0]) : '',
      quantity: '1', unitPrice: String(product.price),
    }])
    updateQuery('')
    setError('')
    if (available.length > 1) window.requestAnimationFrame(() => document.getElementById('sale-variant-' + id)?.focus())
    else searchInput.current?.focus()
  }

  function reset() {
    setDetails(initialDetails)
    setLines([])
    setQuery('')
    setSearch(null)
    setError('')
    setResult(null)
    pending.current = null
    window.requestAnimationFrame(() => searchInput.current?.focus())
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || result) return
    setError('')
    if (lines.length === 0) return setError('حداقل یک محصول به فروش اضافه کنید.')
    if (!validTotal) return setError('مبلغ کل بیشتر از سقف قابل ثبت است.')
    const phone = normalizePhone(details.phone)
    const postalCode = shipping ? normalizePostalCode(details.postalCode) : ''
    if ((shipping || phone) && !isValidCustomerPhone(phone)) return setError('شماره تلفن معتبر ۱۱ رقمی وارد کنید.')
    if (shipping && !isValidPostalCode(postalCode)) return setError('کدپستی معتبر ۱۰ رقمی وارد کنید.')
    if (shipping && (!details.recipientName.trim() || !details.address.trim())) return setError('نام گیرنده و نشانی ارسال را وارد کنید.')
    if (details.channel === 'OTHER_PLATFORM' && !details.platform.trim()) return setError('نام پلتفرم فروش را وارد کنید.')
    if (!details.paymentMethod) return setError('روش پرداخت را انتخاب کنید.')

    const items = []
    for (const line of lines) {
      const variant = line.product.variants.find(row => variantKey(row) === line.variantKey)
      const quantity = Number(line.quantity)
      const unitPrice = Number(line.unitPrice)
      if (!variant || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > variant.stock) {
        return setError('رنگ، سایز یا تعداد «' + line.product.name + '» را با توجه به موجودی بررسی کنید.')
      }
      if (!Number.isSafeInteger(unitPrice) || unitPrice < 1) return setError('قیمت نهایی هر جفت را وارد کنید.')
      items.push({ productId: line.product.id, size: variant.size, color: variant.color, quantity, unitPrice })
    }
    const fields = {
      channel: details.channel,
      platform: details.channel === 'OTHER_PLATFORM' ? details.platform.trim() : undefined,
      paymentMethod: details.paymentMethod, fulfillment: details.fulfillment,
      recipientName: details.recipientName.trim() || undefined,
      phone: phone || undefined,
      postalCode: postalCode || undefined,
      address: shipping ? details.address.trim() : undefined,
      shippingCost: Number(details.shippingCost), items,
    }
    const payload = JSON.stringify(fields)
    if (pending.current?.payload !== payload) pending.current = { payload, key: createRequestKey() }
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    try {
      const response = await fetch('/api/admin/sales', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ ...fields, idempotencyKey: pending.current.key }),
      })
      const data = await response.json().catch(() => null)
      if (controller.signal.aborted) return
      if (!response.ok) {
        const changedStock = stockChanges(data?.outOfStockDetails)
        if (changedStock.length) {
          setLines(current => current.map(line => ({
            ...line,
            product: { ...line.product, variants: line.product.variants.map(variant => {
              const changed = changedStock.find(row => row.productId === line.product.id && variantKey(row) === variantKey(variant))
              return changed ? { ...variant, stock: changed.stock } : variant
            }) },
          })))
        }
        if (response.status >= 500 || response.status === 408) setNeedsRetry(true)
        else if (response.status === 409 || response.status === 400 || response.status === 422) setNeedsRetry(false)
        setError(typeof data?.error === 'string' ? data.error : 'ثبت فروش انجام نشد. دوباره تلاش کنید.')
        return
      }
      if (typeof data?.id !== 'string' || !Number.isSafeInteger(data?.invoiceId) || !Number.isSafeInteger(data?.total)) {
        throw new Error('پاسخ ثبت فروش کامل نیست.')
      }
      setNeedsRetry(false)
      setResult({ id: data.id, invoiceId: data.invoiceId, total: data.total })
      window.requestAnimationFrame(() => resultHeading.current?.focus())
    } catch {
      if (!controller.signal.aborted) {
        setNeedsRetry(true)
        setError('نتیجهٔ ثبت فروش مشخص نیست. برای بررسی نتیجه، دوباره همین فروش را ارسال کنید.')
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>ثبت فروش دستی</h1>
          <p>فروش پرداخت‌شدهٔ حضوری، اینستاگرام یا پلتفرم‌های دیگر را ثبت کنید.</p>
        </div>
        <Link className={styles.ordersLink} href="/admin/sales">فهرست فروش‌ها <ArrowUpLeft size={16} aria-hidden="true" /></Link>
      </header>

      {result ? (
        <section className={styles.success} aria-labelledby="sale-complete">
          <div className={styles.successMark}><CheckCircle2 size={25} aria-hidden="true" /></div>
          <h2 ref={resultHeading} id="sale-complete" tabIndex={-1}>فروش ثبت شد</h2>
          <p>فاکتور {formatPrice(result.invoiceId)} · {formatPrice(result.total)} تومان</p>
          <div className={styles.successActions}>
            <a className={styles.submit} href={'/api/orders/' + encodeURIComponent(result.id) + '/invoice'} download>
              <FileDown size={18} aria-hidden="true" /> دریافت فاکتور
            </a>
            <button type="button" className={styles.ordersLink} onClick={reset}><Plus size={18} aria-hidden="true" /> ثبت فروش دیگر</button>
          </div>
        </section>
      ) : (
        <form className={styles.form} onSubmit={event => void submit(event)}>
          <fieldset className={styles.panel} aria-labelledby="sale-items" disabled={saving || needsRetry}>
            <div className={styles.panelHeading}>
              <Package size={20} aria-hidden="true" />
              <h2 id="sale-items">اقلام فروش</h2>
              {lines.length > 0 && <span>{formatPrice(lines.length)} ردیف</span>}
            </div>
            <label className={styles.field}>جستجوی محصول
              <span className={styles.searchInput}>
                <Search size={18} aria-hidden="true" />
                <input ref={searchInput} type="search" value={query} maxLength={120} autoComplete="off"
                  onChange={event => updateQuery(event.target.value)} onKeyDown={event => {
                    if (event.key === 'Enter') event.preventDefault()
                    if (event.key === 'Escape') updateQuery('')
                  }}
                  placeholder="نام یا کد محصول" />
              </span>
            </label>
            {term.length >= 2 && (
              <div className={styles.searchResults} aria-label="نتیجهٔ جستجوی محصول">
                {activeSearch?.error ? (
                  <div className={styles.searchMessage} role="status">
                    {activeSearch.error}
                    <button type="button" onClick={() => setSearchVersion(current => current + 1)}>تلاش دوباره</button>
                  </div>
                ) : !activeSearch ? <p className={styles.searchMessage} role="status">در حال جستجو…</p>
                  : activeSearch.products?.length ? (
                    <ul>
                      {activeSearch.products.map(product => {
                        const sellable = availableVariants(product, lines).length > 0
                        return (
                          <li key={product.id}>
                            <button type="button" onClick={() => addProduct(product)} disabled={!sellable || lines.length >= maxLines}>
                              <span><strong>{product.name}</strong><bdi className={styles.productCode}>{product.code}</bdi></span>
                              {sellable ? <Plus size={18} aria-hidden="true" /> : <small>ترکیب قابل افزودن ندارد</small>}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  ) : <p className={styles.searchMessage} role="status">محصولی پیدا نشد.</p>}
              </div>
            )}
            {lines.length ? (
              <ul className={styles.lines}>
                {lines.map(line => <LineEditor key={line.id} line={line} lines={lines}
                  change={patch => setLines(current => current.map(row => row.id === line.id ? { ...row, ...patch } : row))}
                  remove={() => setLines(current => current.filter(row => row.id !== line.id))} />)}
              </ul>
            ) : <p className={styles.empty}>محصول را جستجو و به فروش اضافه کنید.</p>}
            {lines.length === maxLines && <p className={styles.searchMessage}>حداکثر {formatPrice(maxLines)} ردیف در هر فروش قابل ثبت است.</p>}
          </fieldset>

          <section className={styles.panel} aria-labelledby="sale-details">
            <div className={styles.panelHeading}><h2 id="sale-details">اطلاعات فروش</h2></div>
            <fieldset className={styles.detailsFields} aria-labelledby="sale-details" disabled={saving || needsRetry}>
              <div className={styles.field}>
                <label htmlFor="sale-channel">کانال فروش</label>
                <EnhancedSelect id="sale-channel" value={details.channel} onChange={event => {
                  const channel = event.target.value as ManualSalesChannel
                  setDetails(current => ({ ...current, channel, fulfillment: channel === 'IN_PERSON' ? 'DELIVERED' : 'PROCESSING' }))
                }}>
                  {channels.map(channel => <option key={channel} value={channel}>{SALES_CHANNEL_LABELS[channel]}</option>)}
                </EnhancedSelect>
              </div>
              <div className={styles.field}>
                <label htmlFor="sale-payment">روش پرداخت</label>
                <EnhancedSelect id="sale-payment" required value={details.paymentMethod}
                  onChange={event => updateDetails('paymentMethod', event.target.value as SaleDetails['paymentMethod'])}>
                  <option value="" disabled>انتخاب روش پرداخت</option>
                  {paymentMethods.map(method => <option key={method} value={method}>{MANUAL_PAYMENT_LABELS[method]}</option>)}
                </EnhancedSelect>
              </div>
              {details.channel === 'OTHER_PLATFORM' && <label className={styles.wide + ' ' + styles.field}>نام پلتفرم
                <input value={details.platform} required maxLength={80} onChange={event => updateDetails('platform', event.target.value)} />
              </label>}
              <div className={styles.field}>
                <label htmlFor="sale-fulfillment">تحویل کالا</label>
                <EnhancedSelect id="sale-fulfillment" value={details.fulfillment}
                  onChange={event => updateDetails('fulfillment', event.target.value as SaleDetails['fulfillment'])}>
                  <option value="DELIVERED">تحویل داده شده</option>
                  <option value="PROCESSING">نیاز به ارسال</option>
                </EnhancedSelect>
              </div>
              <label className={styles.field}><span>هزینهٔ ارسال <span className={styles.unit}>(تومان)</span></span>
                <FormattedNumberInput value={details.shippingCost} max={maxMoney} placeholder="۰" onValueChange={value => updateDetails('shippingCost', value)} />
              </label>
              <label className={styles.field}>{shipping ? 'نام گیرنده' : 'نام خریدار (اختیاری)'}
                <input value={details.recipientName} required={shipping} maxLength={120} onChange={event => updateDetails('recipientName', event.target.value)} />
              </label>
              <label className={styles.field}>{shipping ? 'تلفن گیرنده' : 'تلفن خریدار (اختیاری)'}
                <input type="tel" dir="ltr" value={details.phone} required={shipping} maxLength={28}
                  onChange={event => updateDetails('phone', event.target.value)} />
              </label>
              {shipping && <>
                <label className={styles.field}>کدپستی
                  <input dir="ltr" inputMode="numeric" required value={details.postalCode} maxLength={20}
                    onChange={event => updateDetails('postalCode', event.target.value)} />
                </label>
                <label className={styles.wide + ' ' + styles.field}>نشانی ارسال
                  <textarea required rows={2} value={details.address} maxLength={500} onChange={event => updateDetails('address', event.target.value)} />
                </label>
              </>}
            </fieldset>
            <div className={styles.summary}>
              <dl>
                <div><dt>جمع کالاها</dt><dd>{Number.isSafeInteger(subtotal) && subtotal <= maxMoney ? formatPrice(subtotal) + ' تومان' : '—'}</dd></div>
                <div><dt>ارسال</dt><dd>{Number.isSafeInteger(Number(details.shippingCost)) ? formatPrice(Number(details.shippingCost)) + ' تومان' : '—'}</dd></div>
                <div className={styles.total}><dt>مبلغ نهایی</dt><dd>{validTotal ? formatPrice(total) + ' تومان' : '—'}</dd></div>
              </dl>
              {!validTotal && <p className={styles.error} role="alert">مبلغ کل بیشتر از سقف قابل ثبت است.</p>}
              {error && <p className={styles.error} role="alert">{error}</p>}
              <button className={styles.submit} type="submit" disabled={saving || lines.length === 0 || !validTotal}>
                <CheckCircle2 size={18} aria-hidden="true" /> {saving ? 'در حال ثبت…' : needsRetry ? 'بررسی دوبارهٔ ثبت فروش' : 'ثبت فروش پرداخت‌شده'}
              </button>
            </div>
          </section>
        </form>
      )}
    </div>
  )
}
