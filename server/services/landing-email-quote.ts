import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isPricingPendingOrder, minimumOrderQuantities, type Order, type OrderItem } from '@shared/schema';
import { storedBrookieAddonDetails } from '@shared/brookie-pricing';
import { isQuickDeliveryFeeItem } from '@shared/quick-delivery-fee';

export const emailQuoteSources = ['brookie', 'cookie7', 'lucky', 'anniversary', 'cookieFlight', 'airplaneButter', 'terminalCookie', 'cookieCrew', 'christmasBrookie'] as const;
export type EmailQuoteSource = typeof emailQuoteSources[number];
export function isEmailQuoteSource(value: unknown): value is EmailQuoteSource {
  return emailQuoteSources.includes(value as EmailQuoteSource);
}

export function landingItemDetails(item: OrderItem): string[] {
  if (isQuickDeliveryFeeItem(item)) return [];
  const options = item.options || {};
  const flavors = Array.isArray(options.flavors) ? options.flavors.map((flavor: any) =>
    typeof flavor === 'string' ? flavor : `${flavor.name || flavor.id || ''} ${flavor.quantity ?? flavor.qty ?? ''}개`).join(', ') : '';
  return [
    ...(options.landingSource === 'brookie' ? brookieItemDetails(item) : []),
    options.landingSource === 'christmasBrookie' && options.composition && `구성: ${options.composition}`,
    ...(options.landingSource === 'anniversary' ? [
      `디자인: ${options.designType}형`,
      options.speechBubbleName && `말풍선 이름: ${options.speechBubbleName}`,
      options.heartMessage && `하트 안 문구: ${options.heartMessage}`,
      `하단 문구: ${options.bottomMessage}`,
    ] : []),
    options.packageName && `포장: ${options.packageName}`,
    (options.flavorText || flavors) && `맛 구성: ${options.flavorText || flavors}`,
    options.drink && `음료: ${options.drink}`,
    options.ribbon && '리본 추가',
    options.individuallyWrapped && '개별 포장',
  ].filter(Boolean).map(String);
}

// Documents use only server-built, persisted items, including packaging/add-ons.
export function storedLandingQuote(order: Order, expectedSource?: EmailQuoteSource) {
  const all = Array.isArray(order.orderItems) ? order.orderItems as OrderItem[] : [];
  const metadata = all.find(item => item?.type === 'meta')?.options || {};
  const source = metadata.landingSource;
  if (!isEmailQuoteSource(source) || (expectedSource && source !== expectedSource)) throw new Error('저장된 견적의 상품을 확인할 수 없습니다.');
  if (source === 'brookie') return { ...storedBrookieQuote(order), source, pricingPending: false };
  const pricingPending = isPricingPendingOrder(order);
  const allowedTypes: Record<EmailQuoteSource, string[]> = {
    brookie: ['brownie', 'addon'], cookie7: ['regular', 'packaging', 'addon'], lucky: ['fortune'],
    anniversary: ['addon'],
    christmasBrookie: ['addon'],
    cookieFlight: ['addon'], airplaneButter: ['addon'], terminalCookie: ['addon'], cookieCrew: ['addon'],
  };
  const items = all.filter(item => item?.type !== 'meta');
  const products = items.filter(item => !isQuickDeliveryFeeItem(item));
  const fees = items.filter(isQuickDeliveryFeeItem);
  if (!!metadata.pricingPending !== pricingPending || !products.length || fees.length > 1 || items.some(item =>
    item.options?.landingSource !== source || (isQuickDeliveryFeeItem(item) ? item.quantity !== 1 : !allowedTypes[source].includes(item.type)) ||
    !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(item.price) ||
    (pricingPending && !isQuickDeliveryFeeItem(item) ? item.price !== 0 : item.price < 1) || typeof item.name !== 'string' || !item.name.trim())) {
    throw new Error('저장된 주문 항목의 수량 또는 가격을 확인할 수 없습니다.');
  }
  const total = items.reduce((sum, item) => sum + item.quantity * item.price, 0);
  const quantity = products.filter(item => source !== 'cookie7' || item.type === 'regular').reduce((sum, item) => sum + item.quantity, 0);
  const minimum = source === 'cookieCrew' ? minimumOrderQuantities.cookieCrew : 1;
  if (!Number.isSafeInteger(total) || total !== order.totalPrice || quantity < minimum) {
    throw new Error('저장된 주문 항목과 총 금액 또는 수량이 일치하지 않습니다.');
  }
  return { items, metadata, source, pricingPending, total, quantity };
}

export function createEmailQuoteAccess(token = randomBytes(32).toString('hex')) {
  return {
    token,
    emailQuoteTokenHash: createHash('sha256').update(token).digest('hex'),
    emailQuoteExpiresAt: Date.now() + 30 * 60 * 1000,
  };
}

export function hasEmailQuoteAccess(metadata: Record<string, any>, token: string, now = Date.now()): boolean {
  if (!/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(metadata.emailQuoteTokenHash || '') ||
      !Number.isFinite(metadata.emailQuoteExpiresAt) || metadata.emailQuoteExpiresAt <= now) return false;
  return timingSafeEqual(Buffer.from(metadata.emailQuoteTokenHash, 'hex'), createHash('sha256').update(token).digest());
}

export function maskQuoteEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, Math.min(3, Math.max(1, local.length - 1)))}***@${domain}`;
}

export function brookieItemDetails(item: OrderItem): string[] {
  const options = item.options || {};
  const topperLabels: Record<string, string> = { square: '네모', circle: '동그라미', sign: '팻말', display: '전광판', custom: '주문제작' };
  return [
    options.characterName && `캐릭터: ${options.characterName}`,
    options.paperName && `포장 종이: ${options.paperName}`,
    item.type === 'brownie' && `하트: ${options.heartMessage || '기본 하트'}`,
    ...storedBrookieAddonDetails(options),
    (options.customPaper || options.paper === 'custom') && `커스텀 종이 1줄: ${options.customPaperLine1 || '없음'}`,
    (options.customPaper || options.paper === 'custom') && `커스텀 종이 2줄: ${options.customPaperLine2 || '없음'}`,
    options.topperKind && `토퍼 종류: ${topperLabels[options.topperKind] || options.topperKind}`,
  ].filter(Boolean).map(String);
}

export function storedBrookieQuote(order: Order) {
  const allItems = Array.isArray(order.orderItems) ? order.orderItems as OrderItem[] : [];
  const metadata = allItems.find((item) => item?.type === 'meta')?.options || {};
  const items = allItems.filter((item) => item?.type !== 'meta');
  if (metadata.landingSource !== 'brookie' || metadata.pricingPending || !items.length || items.filter(isQuickDeliveryFeeItem).length > 1 || items.some((item) =>
    item.options?.landingSource !== 'brookie' || !['brownie', 'addon'].includes(item.type) ||
    (isQuickDeliveryFeeItem(item) && item.quantity !== 1) ||
    !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(item.price) || item.price < 1 ||
    typeof item.name !== 'string' || !item.name.trim())) throw new Error('저장된 브루키 견적을 확인할 수 없습니다.');
  const total = items.reduce((sum, item) => sum + item.quantity * item.price, 0);
  const quantity = items.filter((item) => item.type === 'brownie').reduce((sum, item) => sum + item.quantity, 0);
  if (!Number.isSafeInteger(total) || total !== order.totalPrice || quantity < 12) {
    throw new Error('저장된 브루키 항목과 총 금액 또는 수량이 일치하지 않습니다.');
  }
  return { items, metadata, quantity, total };
}
