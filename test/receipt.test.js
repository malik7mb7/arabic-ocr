import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractReceipt, parseAmount, parseDate, csvRow, csvCell, csvHeader, findCurrency } from "../src/receipt.js";
import { cleanText } from "../src/clean.js";

const testset = (name) => readFileSync(new URL(`../testset/images/${name}`, import.meta.url), "utf8");
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("parseAmount reads decimals, thousands and Arabic signs", () => {
  assert.equal(parseAmount("3.770"), "3.770");
  assert.equal(parseAmount("٣٤٫٥٠"), "34.50");
  assert.equal(parseAmount("1,250.500"), "1250.500");
  assert.equal(parseAmount("1.250,50"), "1250.50");
  assert.equal(parseAmount("12,50"), "12.50");
  assert.equal(parseAmount("0,320"), "0.320");
  assert.equal(parseAmount("1,250"), "1250");
  assert.equal(parseAmount("1,250", { threeDecimals: true }), "1.250");
  assert.equal(parseAmount("1,000,000"), "1000000");
  assert.equal(parseAmount("007"), "7");
  assert.equal(parseAmount("1.2.3"), null);
  assert.equal(parseAmount("abc"), null);
});

test("parseDate reads day-first and year-first dates and checks them", () => {
  assert.equal(parseDate("التاريخ: 14/02/2026"), "2026-02-14");
  assert.equal(parseDate("التاريخ: ٠٣/٠٧/٢٠٢٦"), "2026-07-03");
  assert.equal(parseDate("2026-05-09"), "2026-05-09");
  assert.equal(parseDate("09-05-2026"), "2026-05-09");
  assert.equal(parseDate("31/02/2026"), null);
  assert.equal(parseDate("29/02/2028"), "2028-02-29");
  assert.equal(parseDate("12345/02/2026"), null);
  assert.equal(parseDate("no date"), null);
});

for (const id of ["09-receipt-jod", "10-receipt-sar-indic", "13-noisy-receipt"]) {
  test(`all fields from the true text of ${id}`, () => {
    const expected = JSON.parse(testset(`${id}.fields.json`));
    const got = extractReceipt(testset(`${id}.gt.txt`));
    assert.deepEqual({ ...got, warnings: undefined }, { ...expected, warnings: undefined });
    assert.deepEqual(got.warnings, []);
  });
}

test("fields from real tesseract output of the bakery receipt", () => {
  const got = extractReceipt(cleanText(fixture("tesseract-09-receipt-jod.txt")).text);
  assert.equal(got.date, "2026-02-14");
  assert.equal(got.merchant, "مخبز المثال");
  assert.equal(got.total, "3.770");
  assert.equal(got.tax, "0.520");
  assert.equal(got.currency, "JOD");
});

test("a subtotal is not taken for the total, and a percentage is not taken for the tax", () => {
  const got = extractReceipt("متجر\nالمجموع الفرعي: 10.000\nضريبة 16%: 1.600\nالإجمالي: 11.600 دينار");
  assert.equal(got.total, "11.600");
  assert.equal(got.tax, "1.600");
});

test("a total line that mentions tax stays the total", () => {
  const got = extractReceipt("متجر\nالإجمالي شامل الضريبة: 23.000 ريال\nضريبة القيمة المضافة: 3.000");
  assert.equal(got.total, "23.000");
  assert.equal(got.tax, "3.000");
  assert.equal(got.currency, "SAR");
});

test("in a three-decimal currency, a comma before three digits is the decimal sign", () => {
  assert.equal(extractReceipt("متجر\nالإجمالي: ١٢,٥٠٠ دينار").total, "12.500");
  assert.equal(extractReceipt("متجر\nالإجمالي: 12,500 ريال").total, "12500");
});

test("currencies by name and abbreviation; a default when none is named", () => {
  assert.equal(extractReceipt("الإجمالي: 5 دينار كويتي").currency, "KWD");
  assert.equal(extractReceipt("الإجمالي: 5 د.أ").currency, "JOD");
  assert.equal(extractReceipt("الإجمالي: 5 د.إ.م").currency, "AED");
  assert.equal(extractReceipt("الإجمالي: 5 درهم").currency, "AED");
  assert.equal(extractReceipt("الإجمالي: 5 ريال قطري").currency, "QAR");
  assert.equal(extractReceipt("Total: 5 USD").currency, "USD");
  assert.equal(extractReceipt("الإجمالي: 5").currency, null);
  assert.equal(extractReceipt("الإجمالي: 5", { defaultCurrency: "JOD" }).currency, "JOD");
});

test("missing fields are null with warnings, nothing is guessed", () => {
  const got = extractReceipt("سطر بلا أرقام");
  assert.equal(got.total, null);
  assert.equal(got.date, null);
  assert.deepEqual(got.warnings, ["no total found", "no date found"]);
  assert.match(extractReceipt("متجر\nالإجمالي: 1.000\nضريبة: 5.000").warnings.join(), /tax is larger/);
});

test("CSV cells are quoted and cannot start a spreadsheet formula", () => {
  assert.equal(csvCell('قال "مرحبا"'), '"قال ""مرحبا"""');
  assert.equal(csvCell("=HYPERLINK(1)"), `"'=HYPERLINK(1)"`);
  assert.equal(csvCell("+1"), `"'+1"`);
  assert.equal(csvCell("-1"), `"'-1"`);
  assert.equal(csvCell("@x"), `"'@x"`);
  assert.equal(csvCell("سطر\nثان"), '"سطر ثان"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvHeader(), "date,merchant,total,tax,currency,file");
  assert.equal(csvRow({ date: "2026-02-14", merchant: "م", total: "1.000", tax: null, currency: "JOD", file: "a.png" }), '"2026-02-14","م","1.000","","JOD","a.png"');
});

const fields = (t, o) => {
  const r = extractReceipt(t, o);
  delete r.warnings;
  return r;
};

test("currency: د.إ is the dirham, د.أ the Jordanian dinar, codes must stand alone, first one in the text wins", () => {
  assert.equal(fields("سوبرماركت النخيل\nالتاريخ: 01/03/2026\nالإجمالي: 1,250 د.إ").currency, "AED");
  assert.equal(fields("متجر\nالإجمالي: 12.500 د.أ").currency, "JOD");
  assert.equal(fields("Raed Bakery\nالتاريخ: 01/03/2026\nالمجموع: 8,320 دينار").currency, "JOD");
  assert.equal(fields("Nassar Pharmacy\nالإجمالي: 34.50 ريال").currency, "SAR");
  assert.equal(fields("Shop\nTotal 10.00 USD\nيعادل 37.50 ريال").currency, "USD");
  assert.equal(fields("Shop\nTotal 10.00").currency, null);
  assert.equal(findCurrency("Raed and Nassar sold eurocards"), null);
  assert.deepEqual(findCurrency("المبلغ 5 دينار كويتي"), { code: "KWD", index: 9 });
});

test("tax: ض.م must stand alone and tax must be a whole word", () => {
  const egg = fields("بقالة الحي\nالتاريخ: 01/03/2026\nبيض مزارع 12 × 0.500 = 6.000\nضريبة المبيعات: 0.320\nالإجمالي: 8.320 دينار");
  assert.equal(egg.tax, "0.320");
  assert.equal(egg.total, "8.320");
  assert.equal(fields("متجر\nض.م 0.320\nالإجمالي 8.320 دينار").tax, "0.320");
  const taxi = fields("Taxi Co\nDate: 01/03/2026\nTaxi fare 12.00\nTotal 12.00 SAR");
  assert.equal(taxi.tax, null);
  assert.equal(taxi.merchant, "Taxi Co");
});

test("total: Total VAT is the tax and Total items is a count, neither is the total", () => {
  const vat = fields("Shop One\nDate: 01/03/2026\nTotal 34.50 SAR\nTotal VAT 4.50");
  assert.equal(vat.total, "34.50");
  assert.equal(vat.tax, "4.50");
  assert.equal(fields("Shop Two\nDate: 01/03/2026\nTOTAL 34.50\nTotal items: 3 SAR").total, "34.50");
  assert.equal(fields("متجر\nالإجمالي 20.00 ريال\nإجمالي الضريبة 2.61").total, "20.00");
  assert.equal(fields("متجر\nالإجمالي شامل الضريبة 20.00 ريال").total, "20.00");
  assert.equal(fields("متجر\nعدد الأصناف 3\nالمجموع 7.500 دينار").total, "7.500");
});

test("total: the number next to the currency wins over other numbers on the line", () => {
  assert.equal(fields("متجر\nالإجمالي: 25.00 ريال (3 أصناف)").total, "25.00");
  assert.equal(fields("Shop\nTotal SAR 25.00 / items 3").total, "25.00");
  assert.equal(fields("متجر\nالإجمالي 4 قطع 18.000").total, "18.000");
});

test("amounts: Arabic comma, space thousands and dotted thousands", () => {
  assert.equal(fields("متجر\nالإجمالي: ١٢،٥٠٠ دينار").total, "12.500");
  assert.equal(fields("متجر\nالإجمالي: 1 250,00 درهم").total, "1250.00");
  assert.equal(fields("متجر\nالإجمالي: 1.250.000 دينار عراقي").total, "1250000");
  assert.equal(parseAmount("1.250.000"), "1250000");
  assert.equal(parseAmount("1.25.000"), null);
  assert.equal(parseAmount("1 250,00"), "1250.00");
  assert.equal(parseAmount("١٢،٥٠"), "12.50");
});

test("dates: a two-digit year is read on the date line only", () => {
  assert.equal(fields("متجر\nالتاريخ: 01/03/26\nالإجمالي: 12.500 دينار").date, "2026-03-01");
  assert.equal(parseDate("01/03/26"), null);
  assert.equal(parseDate("01/03/26", { shortYear: true }), "2026-03-01");
  assert.equal(parseDate("31/02/26", { shortYear: true }), null);
  assert.equal(fields("متجر\nكمية 3/4/12\nالإجمالي: 2.000 دينار").date, null);
});

test("a CSV cell that starts with a line break or spaces before = is still protected", () => {
  assert.equal(csvCell("\n=1+2"), `"' =1+2"`);
  assert.equal(csvCell("  =1+2"), `"'  =1+2"`);
  assert.equal(csvCell("\r\n@SUM(A1)"), `"' @SUM(A1)"`);
  assert.equal(csvCell("مخبز = خبز"), `"مخبز = خبز"`);
});
