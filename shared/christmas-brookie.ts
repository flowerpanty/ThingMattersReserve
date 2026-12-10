import { orderOperatingSettings } from './product-catalog';

export const CHRISTMAS_SOURCE = 'christmasBrookie';
export const CHRISTMAS_CATALOG_VERSION = 'christmas-2026-v1';
export const CHRISTMAS_RECEIPT_START = '2026-12-01';
const christmasOrdersCloseOn = '2026-12-09';
const christmasOrdersReopenOn = '2026-12-10';
const christmasReopenedReceiptDates = ['2026-12-17', '2026-12-18', '2026-12-19'];
const christmasClosedReceiptDays = [9, 11, 17, 25, 26, 27];
const christmasClosedReceiptDates = christmasClosedReceiptDays.map(day => `2026-12-${String(day).padStart(2, '0')}`);
export const christmasPickupTimes = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00'] as const;
export const christmasProducts = [
  { sku: 'christmas-bear-brookie', name: '곰돌이 브루키', price: 8500, composition: '곰돌이 브루키 1개' },
  { sku: 'christmas-tree-brookie', name: '트리 브루키', price: 9500, composition: '트리 브루키 1개' },
  { sku: 'christmas-brookie-set', name: '브루키 2종 세트', price: 17000, composition: '곰돌이 브루키 1개 + 트리 브루키 1개' },
  { sku: 'christmas-santa-bundle', name: '산타꾸러미 4종', price: 23000, composition: '루돌프초코 · 버터산타 · 말차리스 · 로투스노우맨 각 1개' },
] as const;

export function christmasOrderAvailability(now = new Date()) {
  // Convert to the Seoul calendar before adding the common lead time. Host TZ is irrelevant.
  const seoulDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const minDate = new Date(`${seoulDate}T00:00:00Z`);
  minDate.setUTCDate(minDate.getUTCDate() + orderOperatingSettings.minimumLeadDays);
  const minimumDeliveryDate = [minDate.toISOString().slice(0, 10), CHRISTMAS_RECEIPT_START].sort().at(-1)!;
  const availableDates = seoulDate >= christmasOrdersReopenOn
    ? christmasReopenedReceiptDates.filter(date => date >= minimumDeliveryDate && !orderOperatingSettings.unavailableDates.includes(date))
    : undefined;
  const closed = availableDates ? availableDates.length === 0 : seoulDate >= christmasOrdersCloseOn;
  return {
    source: CHRISTMAS_SOURCE, enabled: !closed, closed, catalogVersion: CHRISTMAS_CATALOG_VERSION,
    minimumDeliveryDate: availableDates?.[0] ?? minimumDeliveryDate,
    availableDates,
    unavailableDates: [...new Set([...orderOperatingSettings.unavailableDates, ...christmasClosedReceiptDates])]
      .filter(date => !availableDates?.includes(date)).sort(),
    pickupTimes: christmasPickupTimes,
    message: closed ? '2026 크리스마스 주문이 모두 마감됐어요. 감사합니다.' : availableDates ?
      `12월 ${availableDates.map(date => `${date.slice(-2)}일`).join('·')}만 크리스마스 수령이 가능해요.` :
      `12월 ${christmasClosedReceiptDays.map(day => `${day}일`).join('·')}은 크리스마스 수령이 마감됐어요. 다른 날짜를 선택해 주세요.`,
  };
}
