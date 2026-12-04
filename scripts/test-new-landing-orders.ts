import assert from 'node:assert/strict';
import express from 'express';
import ExcelJS from 'exceljs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuoteImageTemplate } from '../client/src/components/quote-image-template';

// This test never connects to a database or sends notifications.
process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/test';
delete process.env.MAILGUN_API_KEY;
delete process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
delete process.env.KAKAO_ALIMTALK_API_KEY;

const [{ registerRoutes }, { storage }, { EmailService }, { pushNotificationService }, { kakaoAlimtalkService }, { googleSheetsService }, { buildOrderDataFromOrder }] = await Promise.all([
  import('../server/routes'),
  import('../server/storage'),
  import('../server/services/email-service'),
  import('../server/services/push-notification-service'),
  import('../server/services/kakao-alimtalk-service'),
  import('../server/services/google-sheets-service'),
  import('../server/services/order-data-utils'),
]);

const saved: any[] = [];
(storage as any).createOrder = async (order: any) => {
  const record = { ...order, id: `test-${saved.length + 1}` };
  saved.push(record);
  return record;
};
(storage as any).getOrder = async (id: string) => saved.find((order) => order.id === id);
(EmailService.prototype as any).sendLandingAdminNotification = async () => {};
(pushNotificationService as any).sendNewOrderNotification = async () => {};
const kakaoNotifications: any[] = [];
(kakaoAlimtalkService as any).isEnabled = () => true;
(kakaoAlimtalkService as any).sendAdminNotification = async (payload: any) => { kakaoNotifications.push(payload); };
(googleSheetsService as any).isEnabled = () => false;

const app = express();
app.use(express.json());
app.use((req, _res, next) => { (req as any).session = { adminAuthenticated: true }; next(); });
const server = await registerRoutes(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert(address && typeof address !== 'string');
const endpoint = `http://127.0.0.1:${address.port}/api/landing-orders`;
const common = {
  customerName: '테스트 주문자',
  customerPhone: '010-1234-5678',
  deliveryDate: '2026-10-01',
  deliveryMethod: 'pickup',
  pickupTime: '10:00~11:00',
};

async function post(body: Record<string, unknown>) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...common, ...body }),
  });
  return { status: response.status, result: await response.json() };
}

try {
  let response = await post({ source: 'cookieFlight', quantity: 2, price: 1, totalPrice: 1 });
  assert.equal(response.status, 200);
  assert.equal(response.result.totalPrice, 32000);
  assert.deepEqual(response.result.orderItems, saved[0].orderItems.filter((item: any) => item.type !== 'meta'));
  assert.equal(saved[0].orderItems[0].type, 'addon');
  assert.equal(saved[0].orderItems[0].quantity, 2);
  assert.deepEqual(saved[0].orderItems[0].options.flavors, ['클래식버터', '더블초코', '제주말차', '오렌지']);

  response = await post({ source: 'airplaneButter', quantity: 3, price: 22000 });
  assert.equal(response.status, 200);
  assert.equal(response.result.totalPrice, 7500);
  assert.equal(response.result.orderItems[0].price, 2500);
  assert.equal(saved[1].orderItems[0].price, 2500);
  assert.notEqual(saved[1].orderItems[0].type, 'airplane');
  assert.equal(buildOrderDataFromOrder(saved[1]).airplaneSandwich, 0);
  const flightQuote = (googleSheetsService as any).buildQuoteRows(saved[0]);
  assert.equal(flightQuote.totalAmount, 32000);
  assert.equal(flightQuote.rows[0].quantity, '2BOX');
  assert(flightQuote.detailLines.join(' ').includes('제주말차'));
  const butterQuote = (googleSheetsService as any).buildQuoteRows(saved[1]);
  assert.equal(butterQuote.totalAmount, 7500);
  assert.equal(butterQuote.rows[0].price, 2500);

  response = await post({ source: 'cookieCrew', crewQuantities: { captain: 3, blue: 2, orange: 3, green: 4 }, price: 1, totalPrice: 1, pricingPending: true });
  assert.equal(response.status, 200);
  assert.equal(response.result.pricingPending, false);
  assert.equal(response.result.totalPrice, 102000);
  assert.equal(saved[2].totalPrice, 102000);
  assert.deepEqual(saved[2].orderItems.slice(0, 4).map((item: any) => [item.name, item.quantity, item.price]),
    [['쿠키기장', 3, 8500], ['쿠키블루', 2, 8500], ['쿠키오렌지', 3, 8500], ['쿠키그린', 4, 8500]]);
  assert.equal(saved[2].orderItems.at(-1).options.pricingPending, false);
  assert.equal(kakaoNotifications.at(-1).totalPrice, 102000);
  const email = (new EmailService() as any).generateLandingAdminEmailHTML({ order: saved[2], sourceLabel: '쿠키크루' });
  assert(email.includes('102,000원'));
  assert(!email.includes('가격 상담 필요'));
  assert(email.includes('쿠키기장') && email.includes('쿠키블루'));
  const crewSheetRow = (googleSheetsService as any).orderToRowData(saved[2]);
  assert.equal(crewSheetRow[23], 102000);
  assert(crewSheetRow[26].includes('쿠키기장 3개'));
  let appendedColumns = 0;
  (googleSheetsService as any).sheets = { spreadsheets: {
    get: async () => ({ data: { sheets: [{ properties: { sheetId: 0, title: '주문목록', gridProperties: { columnCount: 26 } } }] } }),
    batchUpdate: async (request: any) => { appendedColumns = request.requestBody.requests[0].appendDimension.length; },
  } };
  await (googleSheetsService as any).ensureLandingDetailColumn('주문목록');
  assert.equal(appendedColumns, 1);

  for (const [index, name, quantity, price, total] of [
    [0, '쿠키 플라이트', '2BOX', 16000, 32000],
    [1, '비행기 버터쿠키', '3개', 2500, 7500],
  ] as const) {
    const excelResponse = await fetch(`http://127.0.0.1:${address.port}/api/orders/${saved[index].id}/quote-excel`);
    assert.equal(excelResponse.status, 200);
    assert.match(excelResponse.headers.get('content-type') || '', /spreadsheetml/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await excelResponse.arrayBuffer()));
    const sheet = workbook.worksheets[0];
    assert.equal(sheet.getCell('A6').value, name);
    assert.equal(sheet.getCell('B6').value, quantity);
    assert.equal(sheet.getCell('C6').value, price);
    assert.equal(sheet.getCell('D6').value, total);
    assert.equal(sheet.getCell('D8').value, total);
    assert(!sheet.getColumn(1).values.includes('비행기샌드쿠키'));
  }
  const crewExcelResponse = await fetch(`http://127.0.0.1:${address.port}/api/orders/${saved[2].id}/quote-excel`);
  assert.equal(crewExcelResponse.status, 200);
  const crewWorkbook = new ExcelJS.Workbook();
  await crewWorkbook.xlsx.load(Buffer.from(await crewExcelResponse.arrayBuffer()));
  const crewSheet = crewWorkbook.worksheets[0];
  assert.deepEqual([6, 7, 8, 9].map(row => crewSheet.getCell(row, 3).value), [8500, 8500, 8500, 8500]);
  assert.equal(crewSheet.getCell('D11').value, 102000);

  response = await post({ source: 'terminalCookie', quantity: 2, price: 1, totalPrice: 1, pricingPending: true });
  assert.equal(response.status, 200);
  assert.equal(response.result.totalPrice, 48000);
  assert.equal(response.result.orderItems[0].price, 24000);
  assert.equal(response.result.pricingPending, false);
  const terminal = saved[3];
  assert.equal(terminal.orderItems[0].type, 'addon');
  assert.equal(terminal.orderItems[0].name, 'TERMINAL 카라멜 샌드쿠키');
  assert.equal(terminal.orderItems[0].quantity, 2);
  assert.equal(terminal.orderItems[0].price, 24000);
  assert.deepEqual(terminal.orderItems[0].options.flavors, ['피스타치오', '패션프루츠코코넛', '제주말차레몬', '흑임자', '커피 밀크 초콜릿', '무화과피칸']);
  assert.equal(terminal.orderItems.at(-1).options.pricingPending, false);
  assert.equal(buildOrderDataFromOrder(terminal).airplaneSandwich, 0);
  assert.deepEqual(buildOrderDataFromOrder(terminal).regularCookies, {});
  const terminalEmail = (new EmailService() as any).generateLandingAdminEmailHTML({ order: terminal, sourceLabel: '터미널쿠키' });
  assert(terminalEmail.includes('48,000원') && terminalEmail.includes('맛 구성: 피스타치오'));
  assert(!terminalEmail.includes('가격 상담 필요'));
  const terminalSheetRow = (googleSheetsService as any).orderToRowData(terminal);
  assert.equal(terminalSheetRow[23], 48000);
  assert(terminalSheetRow[26].includes('맛 구성: 피스타치오'));
  const terminalQuote = (googleSheetsService as any).buildQuoteRows(terminal);
  assert.equal(terminalQuote.totalAmount, 48000);
  assert.equal(terminalQuote.rows[0].price, 24000);
  assert.equal(kakaoNotifications.at(-1).pricingPending, false);
  assert.equal(kakaoNotifications.at(-1).totalPrice, 48000);
  const terminalQuoteImage = renderToStaticMarkup(React.createElement(QuoteImageTemplate, { order: terminal }));
  assert(terminalQuoteImage.includes('48,000원') && terminalQuoteImage.includes('피스타치오'));
  assert(!terminalQuoteImage.includes('가격 상담 필요'));
  const terminalExcelResponse = await fetch(`http://127.0.0.1:${address.port}/api/orders/${terminal.id}/quote-excel`);
  assert.equal(terminalExcelResponse.status, 200);
  const terminalWorkbook = new ExcelJS.Workbook();
  await terminalWorkbook.xlsx.load(Buffer.from(await terminalExcelResponse.arrayBuffer()));
  const terminalSheet = terminalWorkbook.worksheets[0];
  assert.equal(terminalSheet.getCell('A6').value, 'TERMINAL 카라멜 샌드쿠키');
  assert.equal(terminalSheet.getCell('B6').value, '2');
  assert.equal(terminalSheet.getCell('C6').value, 24000);
  assert.equal(terminalSheet.getCell('D6').value, 48000);
  assert.equal(terminalSheet.getCell('D8').value, 48000);
  assert(String(terminalSheet.getCell('A10').value).includes('피스타치오'));
  response = await post({ source: 'terminalCookie', quantity: 1 });
  assert.equal(response.status, 200);
  assert.equal(response.result.totalPrice, 24000);

  for (const existing of [
    { source: 'brookie', combos: [{ character: 'bear', paper: 'navy', qty: 12 }] },
    { source: 'cookie7', packageId: 'one-box', flavorQty: { 'double-choco': 1 } },
    { source: 'lucky', quantity: 1 },
  ]) {
    response = await post(existing);
    assert.equal(response.status, 200);
    assert(response.result.totalPrice > 0);
  }

  response = await post({ source: 'airplaneButter', quantity: 10, price: 1, totalPrice: 1 });
  assert.equal(response.status, 200);
  assert.equal(response.result.totalPrice, 25000);
  assert.equal(response.result.orderItems[0].quantity, 10);

  for (const invalid of [
    { source: 'cookieCrew', crewQuantities: { captain: 0, blue: 0, orange: 0, green: 0 } },
    { source: 'cookieCrew', crewQuantities: { captain: 3, blue: 2, orange: 3, green: 3 } },
    { source: 'cookieCrew', crewQuantities: { magnet: 1 } },
    { source: 'cookieFlight', quantity: 0 },
    { source: 'airplaneButter', quantity: 1.5 },
    { source: 'terminalCookie', quantity: 0 },
    { source: 'terminalCookie', quantity: 1.5 },
    { source: 'terminalCookie', quantity: 1, preferredFlavors: ['초코'] },
    { source: 'terminalCookie', quantity: 1, preferredFlavors: ['피스타치오', '피스타치오'] },
    { source: 'unknown', quantity: 1 },
  ]) {
    response = await post(invalid);
    assert.equal(response.status, 400);
    if ('crewQuantities' in invalid && 'green' in invalid.crewQuantities) {
      assert.match(response.result.message, /최소 12개/);
    }
  }
  assert.equal(saved.length, 9);
  console.log('Landing order API, saved quote items, Excel/Sheets/email/Kakao data, and existing products: 9 valid and 10 invalid cases passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
