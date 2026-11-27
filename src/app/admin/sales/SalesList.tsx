'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowUpLeft, ChevronLeft, ChevronRight, FileDown, Plus, ReceiptText } from 'lucide-react'
import EnhancedSelect from '@/components/ui/EnhancedSelect'
import PersianDatePicker from '@/components/ui/PersianDatePicker'
import { SALES_CHANNEL_LABELS, SALES_PAYMENT_METHOD_LABELS, salesChannelLabel, salesPaymentMethodLabel, type SalesPaymentMethod } from '@/lib/sales-channel'
import { MAX_REPORT_DAYS, SALES_TIME_ZONE, orderStatusLabels, type SalesChannelFilter, type SalesLedgerReport, type SalesLedgerRow, type SalesRangePreset } from '@/lib/sales-report'
import { formatPrice } from '@/lib/utils'
import styles from './sales-list.module.css'

const presets: Record<SalesRangePreset, string> = {
  '7d': '۷ روز اخیر', '30d': '۳۰ روز اخیر', '90d': '۹۰ روز اخیر', month: 'ماه شمسی جاری', custom: 'بازهٔ دلخواه',
}
const defaultRange = { preset: '90d' as SalesRangePreset, from: '', to: '' }
const dateFormatter = new Intl.DateTimeFormat('fa-IR', {
  timeZone: SALES_TIME_ZONE, year: 'numeric', month: 'short', day: 'numeric',
})

function formatDate(value: string) {
  return dateFormatter.format(new Date(value.length === 10 ? `${value}T12:00:00Z` : value))
}

type Result = { key: string; report: SalesLedgerReport } | { key: string; error: string }

function SaleRow({ order }: { order: SalesLedgerRow }) {
  const id = encodeURIComponent(order.id)
  const reference = `#${order.id.slice(-8)}`
  return (
    <li className={styles.row}>
      <div className={styles.identity}>
        <span className={styles.cellLabel}>سفارش و مشتری</span>
        <bdi className={styles.orderId} title={order.id}>{reference}</bdi>
        <strong dir="auto">{order.customerName}</strong>
      </div>
      <div className={styles.cell}>
        <span className={styles.cellLabel}>تاریخ و کانال</span>
        <time dateTime={order.createdAt}>{formatDate(order.createdAt)}</time>
        <span className={styles.channel} dir="auto">{salesChannelLabel(order.salesChannel, order.salesPlatform)}</span>
      </div>
      <div className={styles.cell}>
        <span className={styles.cellLabel}>روش پرداخت</span>
        <span>{salesPaymentMethodLabel(order.paymentMethod)}</span>
      </div>
      <div className={styles.cell}>
        <span className={styles.cellLabel}>وضعیت سفارش</span>
        <span className={styles.status} data-status={order.status}>{order.status === 'PENDING' ? 'در انتظار بررسی' : orderStatusLabels[order.status]}</span>
      </div>
      <div className={styles.amount}>
        <span className={styles.cellLabel}>مبلغ کل</span>
        <strong>{formatPrice(order.total)} <small>تومان</small></strong>
      </div>
      <div className={styles.actions}>
        <Link href={`/admin/orders?orderId=${id}`} className={styles.action} aria-label={`جزئیات سفارش ${reference}`}>
          جزئیات سفارش <ArrowUpLeft size={14} aria-hidden="true" />
        </Link>
        {order.invoice && <a href={`/api/orders/${id}/invoice`} download className={styles.action} aria-label={`دریافت فاکتور سفارش ${reference}`}>
          فاکتور <FileDown size={14} aria-hidden="true" />
        </a>}
      </div>
    </li>
  )
}

export default function SalesList() {
  const [range, setRange] = useState(defaultRange)
  const [customMode, setCustomMode] = useState(false)
  const [draft, setDraft] = useState({ from: '', to: '' })
  const [dateError, setDateError] = useState('')
  const [channel, setChannel] = useState<SalesChannelFilter>('all')
  const [method, setMethod] = useState<SalesPaymentMethod | 'all'>('all')
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<Result | null>(null)

  const params = new URLSearchParams({ range: range.preset, channel, method, payment: 'paid', page: String(page), pageSize: '25' })
  if (range.preset === 'custom') {
    params.set('from', range.from)
    params.set('to', range.to)
  }
  const url = `/api/admin/reports/orders?${params}`
  const key = `${url}|${revision}`
  const current = result?.key === key ? result : null

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal })
        const data = await response.json().catch(() => null)
        if (!response.ok || !Array.isArray(data?.orders) || !data.range || !data.pagination) {
          throw new Error(typeof data?.error === 'string' ? data.error : 'فهرست فروش‌ها دریافت نشد.')
        }
        if (!controller.signal.aborted) setResult({ key, report: data })
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ key, error: error instanceof Error && error.name !== 'TypeError' ? error.message : 'ارتباط با سرور برقرار نشد.' })
        }
      }
    }
    void load()
    return () => controller.abort()
  }, [key, url])

  function selectPreset(preset: SalesRangePreset) {
    setCustomMode(preset === 'custom')
    setDateError('')
    if (preset !== 'custom') {
      setRange({ ...defaultRange, preset })
      setPage(1)
    }
  }

  function changeDraft(field: 'from' | 'to', value: string) {
    setDraft((dates) => ({ ...dates, [field]: value }))
    setDateError('')
  }

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const start = Date.parse(`${draft.from}T00:00:00Z`)
    const end = Date.parse(`${draft.to}T00:00:00Z`)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return setDateError('تاریخ شروع و پایان را انتخاب کنید.')
    if (start > end) return setDateError('تاریخ پایان باید در روز شروع یا پس از آن باشد.')
    if ((end - start) / 86_400_000 + 1 > MAX_REPORT_DAYS) {
      return setDateError(`بازهٔ فروش می‌تواند حداکثر ${formatPrice(MAX_REPORT_DAYS)} روز باشد.`)
    }
    setDateError('')
    setRange({ preset: 'custom', ...draft })
    setPage(1)
  }

  function resetFilters() {
    selectPreset(defaultRange.preset)
    setDraft({ from: '', to: '' })
    setChannel('all')
    setMethod('all')
  }

  const report = current && 'report' in current ? current.report : null
  const filtered = customMode || range.preset !== defaultRange.preset || channel !== 'all' || method !== 'all'

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div><h1>فروش‌ها</h1><p>فروش‌های پرداخت‌شدهٔ فروشگاه، حضوری و پلتفرم‌ها</p></div>
        <Link href="/admin/sales/new" className={styles.primary}><Plus size={17} aria-hidden="true" /> ثبت فروش دستی</Link>
      </header>

      <section className={styles.filters} aria-label="فیلتر فروش‌ها">
        <div className={styles.filterFields}>
          <label className={styles.field} htmlFor="sales-list-period">
            بازهٔ تاریخ ثبت
            <EnhancedSelect id="sales-list-period" value={customMode ? 'custom' : range.preset}
              onChange={event => selectPreset(event.target.value as SalesRangePreset)}>
              {Object.entries(presets).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </EnhancedSelect>
          </label>
          <label className={styles.field} htmlFor="sales-list-channel">
            کانال فروش
            <EnhancedSelect id="sales-list-channel" value={channel}
              onChange={event => { setChannel(event.target.value as SalesChannelFilter); setPage(1) }}>
              <option value="all">همهٔ کانال‌ها</option>
              {Object.entries(SALES_CHANNEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </EnhancedSelect>
          </label>
          <label className={styles.field} htmlFor="sales-list-payment">
            روش پرداخت
            <EnhancedSelect id="sales-list-payment" value={method}
              onChange={event => { setMethod(event.target.value as SalesPaymentMethod | 'all'); setPage(1) }}>
              <option value="all">همهٔ روش‌ها</option>
              {Object.entries(SALES_PAYMENT_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </EnhancedSelect>
          </label>
        </div>
        {customMode && <form className={styles.dateForm} onSubmit={applyDates}>
          <div className={styles.field}>
            <label htmlFor="sales-list-from">از تاریخ</label>
            <PersianDatePicker id="sales-list-from" value={draft.from} max={draft.to || undefined}
              onChange={value => changeDraft('from', value)} required />
          </div>
          <div className={styles.field}>
            <label htmlFor="sales-list-to">تا تاریخ</label>
            <PersianDatePicker id="sales-list-to" value={draft.to} min={draft.from || undefined}
              onChange={value => changeDraft('to', value)} required />
          </div>
          <button type="submit" className={styles.secondary}>اعمال تاریخ</button>
          {dateError && <p className={styles.dateError} role="alert">{dateError}</p>}
        </form>}
        {filtered && <button type="button" className={styles.reset} onClick={resetFilters}>پاک کردن فیلترها</button>}
      </section>

      <section className={styles.list} aria-labelledby="sales-list-heading" aria-busy={!current}>
        <div className={styles.listHeading}>
          <h2 id="sales-list-heading">فهرست فروش‌ها</h2>
          {report && <p>{formatPrice(report.pagination.total)} فروش <span>·</span> {formatDate(report.range.from)} تا {formatDate(report.range.to)}</p>}
        </div>
        {!current ? <p className={styles.notice} role="status">در حال دریافت فروش‌ها…</p>
          : 'error' in current ? <div className={styles.notice} role="alert">
            <p>{current.error}</p><button type="button" className={styles.secondary} onClick={() => setRevision(value => value + 1)}>تلاش دوباره</button>
          </div>
          : current.report.orders.length ? <>
            <div className={styles.columns} aria-hidden="true">
              <span>سفارش و مشتری</span><span>تاریخ و کانال</span><span>روش پرداخت</span><span>وضعیت سفارش</span><span>مبلغ کل</span><span>مدارک و جزئیات</span>
            </div>
            <ul className={styles.rows}>
              {current.report.orders.map(order => <SaleRow key={order.id} order={order} />)}
            </ul>
            {current.report.pagination.pages > 1 && <nav className={styles.pagination} aria-label="صفحه‌بندی فروش‌ها">
              <p>صفحهٔ {formatPrice(current.report.pagination.page)} از {formatPrice(current.report.pagination.pages)}</p>
              <div>
                <button type="button" className={styles.secondary} disabled={page <= 1} onClick={() => setPage(value => value - 1)}>
                  <ChevronRight size={15} aria-hidden="true" /> قبلی
                </button>
                <button type="button" className={styles.secondary} disabled={page >= current.report.pagination.pages} onClick={() => setPage(value => value + 1)}>
                  بعدی <ChevronLeft size={15} aria-hidden="true" />
                </button>
              </div>
            </nav>}
          </> : <div className={styles.notice}>
            <ReceiptText size={27} aria-hidden="true" />
            {current.report.pagination.total > 0 ? <>
              <strong>این صفحه دیگر فروشی ندارد.</strong>
              <button type="button" className={styles.secondary} onClick={() => setPage(current.report.pagination.pages)}>رفتن به آخرین صفحه</button>
            </> : <strong>فروشی مطابق این بازه و فیلترها پیدا نشد.</strong>}
          </div>}
      </section>
    </div>
  )
}
