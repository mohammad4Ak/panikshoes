import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { connection } from 'next/server'
import ProductDetail from '@/components/shop/ProductDetail'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export const metadata: Metadata = {
  title: 'پیش‌نمایش پیش‌نویس',
  robots: { index: false, follow: false },
}

export default async function ProductPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  await connection()
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  if (session.user.role !== 'ADMIN') redirect('/')

  const { id } = await params
  if (!id || id.length > 128) notFound()
  const draft = await prisma.product.findFirst({
    where: { id, status: 'DRAFT' },
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      price: true,
      salePrice: true,
      saleStartsAt: true,
      saleEndsAt: true,
      images: true,
      category: { select: { name: true } },
      sizes: true,
      colors: true,
      inventoryConfigured: true,
      variants: { where: { isActive: true }, select: { id: true, size: true, color: true, stock: true, isActive: true } },
      specifications: true,
    },
  })
  if (!draft) notFound()

  const { saleStartsAt, saleEndsAt, specifications, images, ...product } = draft
  const details = Array.isArray(specifications) ? specifications.flatMap((item) => (
    item && typeof item === 'object' && !Array.isArray(item) && typeof item.name === 'string' && typeof item.value === 'string'
      ? [{ name: item.name, value: item.value }]
      : []
  )) : []
  return <ProductDetail key={draft.id} preview={{
    now: new Date().getTime(),
    product: {
      ...product,
      status: 'DRAFT',
      saleStartsAt: saleStartsAt?.toISOString() ?? null,
      saleEndsAt: saleEndsAt?.toISOString() ?? null,
      specifications: details,
      images: images.filter(Boolean),
    },
  }} />
}
