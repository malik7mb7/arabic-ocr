import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractReceipt, parseAmount, parseDate, csvRow, csvCell, csvHeader, findCurrency, countryMarkers, checkCountry } from "../src/receipt.js";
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
    const { warnings, currencyText, currencyNote, ...got } = extractReceipt(testset(`${id}.gt.txt`));
    assert.deepEqual(got, expected);
    assert.deepEqual(warnings, []);
    assert.equal(currencyNote, null);
    assert.ok(currencyText);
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
  assert.equal(extractReceipt("الإجمالي: 5 درهم إماراتي").currency, "AED");
  assert.equal(extractReceipt("الإجمالي: 5 درهم مغربي").currency, "MAD");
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
  const big = extractReceipt("متجر\nالإجمالي: 1.000\nضريبة: 5.000");
  assert.equal(big.tax, null);
  assert.match(big.warnings.join(), /larger than the total, so no tax was taken/);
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

// A plain dirham (درهم, DH, Dhs) is used in the UAE (AED) and in Morocco (MAD). Every receipt and
// phone number below is made up.
const dirham = (t, o) => {
  const r = extractReceipt(t, o);
  return { currency: r.currency, currencyText: r.currencyText, note: r.currencyNote, warnings: r.warnings };
};
const PLAIN = "متجر المثال\nالتاريخ: 01/03/2026\nالإجمالي: 50.00 درهم";

test("dirham: an explicit country AE gives AED and MA gives MAD, in any case", () => {
  const ae = dirham(PLAIN, { country: "AE" });
  assert.equal(ae.currency, "AED");
  assert.equal(ae.currencyText, "درهم");
  assert.match(ae.note, /read as AED because the country is AE/);
  assert.deepEqual(ae.warnings, []);
  const ma = dirham(PLAIN, { country: "ma" });
  assert.equal(ma.currency, "MAD");
  assert.match(ma.note, /read as MAD because the country is MA/);
  assert.equal(checkCountry(" ae "), "AE");
  assert.equal(checkCountry(""), null);
  assert.equal(checkCountry(null), null);
});

test("dirham: an explicit country wins over signs in the text", () => {
  assert.equal(dirham("متجر دبي\nالإجمالي: 50 درهم", { country: "MA" }).currency, "MAD");
  assert.equal(dirham("متجر الرباط\nالإجمالي: 50 درهم", { country: "AE" }).currency, "AED");
});

test("dirham: an unknown country code is refused", () => {
  assert.throws(() => extractReceipt(PLAIN, { country: "SA" }), { name: "RangeError", message: /Unknown country: SA\. Use AE or MA/ });
  assert.throws(() => extractReceipt(PLAIN, { country: "Morocco" }), RangeError);
});

test("dirham: MA is inferred from each kind of Moroccan sign", () => {
  const cases = [
    ["متجر المثال\nالإجمالي: 50.00 درهم\nشكراً، د.م.", "د.م."],
    ["متجر المثال\nالإجمالي: 50.00 درهم\nPaid in MAD", "MAD"],
    ["متجر المثال - المغرب\nالإجمالي: 50.00 درهم", "المغرب"],
    ["متجر المثال\nالمملكة المغربية\nالإجمالي: 50.00 درهم", "المملكة المغربية"],
    ["متجر المثال\nهاتف: +212 500 000 000\nالإجمالي: 50.00 درهم", "+212"],
    ["متجر المثال\nهاتف: (+212) 500000000\nالإجمالي: 50.00 درهم", "+212"],
    ["متجر المثال\nwww.example.ma\nالإجمالي: 50.00 درهم", ".ma"],
    ["متجر المثال\nالدار البيضاء\nالإجمالي: 50.00 درهم", "الدار البيضاء"],
    ["متجر المثال، الرباط\nالإجمالي: 50.00 درهم", "الرباط"],
    ["متجر المثال - مراكش\nالإجمالي: 50.00 درهم", "مراكش"],
    ["متجر المثال، فاس\nالإجمالي: 50.00 درهم", "فاس"],
    ["متجر المثال، طنجة\nالإجمالي: 50.00 درهم", "طنجة"],
    ["متجر المثال، أكادير\nالإجمالي: 50.00 درهم", "أكادير"],
    ["Boutique Exemple, Casablanca\nTotal 50,00 DH", "Casablanca"],
  ];
  for (const [text, sign] of cases) {
    const r = dirham(text);
    assert.equal(r.currency, "MAD", text);
    assert.match(r.note, /read as MAD from signs of Morocco/, text);
    assert.ok(r.note.includes(sign), `${text}: ${r.note}`);
    assert.ok(!r.warnings.some((w) => w.includes("dirham")), text);
  }
});

test("dirham: AE is inferred from each kind of Emirati sign", () => {
  const cases = [
    ["متجر المثال\nالإجمالي: 50.00 درهم\nالمبلغ بـ د.إ", "د.إ"],
    ["متجر المثال\nالإجمالي: 50.00 درهم\nPaid in AED", "AED"],
    ["متجر المثال - الإمارات\nالإجمالي: 50.00 درهم", "الإمارات"],
    ["متجر المثال\nالإمارات العربية المتحدة\nالإجمالي: 50.00 درهم", "الإمارات العربية المتحدة"],
    ["متجر المثال\nهاتف: +971 4 000 0000\nالإجمالي: 50.00 درهم", "+971"],
    ["متجر المثال\nwww.example.ae\nالإجمالي: 50.00 درهم", ".ae"],
    ["متجر المثال، دبي\nالإجمالي: 50.00 درهم", "دبي"],
    ["متجر المثال، أبوظبي\nالإجمالي: 50.00 درهم", "أبوظبي"],
    ["متجر المثال، الشارقة\nالإجمالي: 50.00 درهم", "الشارقة"],
    ["متجر المثال، عجمان\nالإجمالي: 50.00 درهم", "عجمان"],
    ["متجر المثال، العين\nالإجمالي: 50.00 درهم", "العين"],
    ["Example Store, Dubai\nTotal Dhs 50.00", "Dubai"],
  ];
  for (const [text, sign] of cases) {
    const r = dirham(text);
    assert.equal(r.currency, "AED", text);
    assert.match(r.note, /read as AED from signs of the UAE/, text);
    assert.ok(r.note.includes(sign), `${text}: ${r.note}`);
  }
});

test("dirham: signs of both countries leave the currency unknown", () => {
  const r = dirham("متجر المثال، دبي\nفرع الدار البيضاء\nالإجمالي: 50.00 درهم");
  assert.equal(r.currency, null);
  assert.equal(r.currencyText, "درهم");
  assert.match(r.note, /points to both countries \(UAE: دبي; Morocco: الدار البيضاء\)/);
  assert.ok(r.warnings.includes(r.note));
  const phones = dirham("Shop\nTel +971 4 000 0000 / +212 500 000 000\nTotal 50.00 DH");
  assert.equal(phones.currency, null);
  assert.equal(phones.currencyText, "DH");
});

test("dirham: no country and no signs leave the currency unknown, with the word kept", () => {
  for (const [text, written] of [[PLAIN, "درهم"], ["Shop\nTotal 50.00 DH", "DH"], ["Shop\nTotal Dhs. 50.00", "Dhs."], ["متجر\nالإجمالي: 50 دراهم", "دراهم"]]) {
    const r = dirham(text);
    assert.equal(r.currency, null, text);
    assert.equal(r.currencyText, written, text);
    assert.match(r.note, /may be the UAE dirham \(AED\) or the Moroccan dirham \(MAD\), and the text does not say which country/, text);
    assert.ok(r.warnings.includes(r.note), text);
  }
  // A default currency is only for text that names no currency at all.
  assert.equal(dirham(PLAIN, { defaultCurrency: "JOD" }).currency, null);
  // The plain dirham amount is still read.
  assert.equal(extractReceipt(PLAIN).total, "50.00");
});

test("dirham: explicit signs on the amount resolve directly, whatever the country", () => {
  assert.equal(dirham("متجر\nالإجمالي: 50 د.إ", { country: "MA" }).currency, "AED");
  assert.equal(dirham("متجر\nالإجمالي: 50 د.م.", { country: "AE" }).currency, "MAD");
  assert.equal(dirham("Shop, Rabat\nTotal 50 AED").currency, "AED");
  assert.equal(dirham("Shop, Dubai\nTotal 50 MAD").currency, "MAD");
  assert.equal(dirham("متجر\nالإجمالي: 5 د.إ.م").note, null);
  assert.equal(findCurrency("المبلغ 5 درهم").code, null);
});

test("dirham: names inside other words and other numbers are not signs of a country", () => {
  assert.deepEqual(countryMarkers("مطعم فاسد\nRabatt 10%\nرقم 2120000 و9710000\nصيدلية العينة\nفاتورة رقم 00212\nMade in Fezzan"), { AE: [], MA: [] });
  assert.equal(dirham("مطعم فاسد\nالإجمالي: 50 درهم").currency, null);
  assert.deepEqual(countryMarkers("+212 500\n+971 4"), { AE: ["+971"], MA: ["+212"] });
});

test("CSV: an unknown dirham keeps the word as written in the currency cell", () => {
  const r = { ...extractReceipt(PLAIN), file: "r.png" };
  assert.equal(csvRow(r), '"2026-03-01","متجر المثال","50.00","","درهم","r.png"');
  assert.equal(csvRow({ ...extractReceipt(PLAIN, { country: "MA" }), file: "r.png" }), '"2026-03-01","متجر المثال","50.00","","MAD","r.png"');
});

test("a VAT registration number or an invoice number is not taken as the tax", () => {
  const sa = extractReceipt("مطعم الريف\nرقم تسجيل ضريبة القيمة المضافة: 310123456700003\nالتاريخ: 14/02/2026\nالمجموع قبل الضريبة 100.00\nضريبة القيمة المضافة 15% 15.00\nالإجمالي شامل الضريبة 115.00 ريال");
  assert.equal(sa.tax, "15.00");
  assert.equal(sa.total, "115.00");
  assert.deepEqual(sa.warnings, []);
  assert.equal(extractReceipt("Shop\nVAT No: 310123456700003\nTotal 115.00 SAR").tax, null);
  assert.equal(extractReceipt("Shop\nTax Invoice No. 4471\nTotal 115.00 SAR").tax, null);
  assert.equal(extractReceipt("Shop\nTax Invoice No. 4471\nTotal 115.00 SAR\nVAT 15.00").tax, "15.00");
  assert.equal(extractReceipt("Shop\nTRN 100234567800003\nTotal 105.00 AED\nVAT 5.00").tax, "5.00");
  assert.equal(extractReceipt("متجر\nالرقم الضريبي 12345678\nالإجمالي 10.000 دينار\nضريبة المبيعات 1.380").tax, "1.380");
});

test("a tax larger than the total or a long whole number is skipped for the next tax line", () => {
  assert.equal(extractReceipt("Shop\nTotal 10.00 SAR\nTax 3101234\nVAT 1.30").tax, "1.30");
  assert.equal(extractReceipt("Shop\nTotal 10.00 SAR\nTax 50.00\nVAT 1.30").tax, "1.30");
});

test("a rate and an amount separated by a space: the rate is left out, the amount is read", () => {
  assert.equal(extractReceipt("Shop\nTotal 115.00 SAR\nVAT 15% 15.00").tax, "15.00");
  assert.equal(extractReceipt("متجر\nالإجمالي 115.00 ريال\nضريبة القيمة المضافة 15% 15.00").tax, "15.00");
  assert.equal(extractReceipt("متجر\nالإجمالي شامل الضريبة 15% 115.00").total, "115.00");
  assert.equal(extractReceipt("Shop\nTotal 115.00 SAR\nVAT %15 15.00").tax, "15.00");
  assert.equal(extractReceipt("Shop\nTotal 115.00 SAR\nVAT (15%) 15.00").tax, "15.00");
  assert.equal(extractReceipt("Shop\nTotal 115.00 SAR\nVAT 15 % 15.00").tax, "15.00");
  assert.equal(extractReceipt("Shop\nTotal 115.00\nVAT 15%").tax, null);
});

test("the amount paid and the change are not taken for the total", () => {
  assert.equal(extractReceipt("Shop\nTotal 12.50 USD\nTotal paid 20.00\nChange 7.50").total, "12.50");
  assert.equal(extractReceipt("Shop\nTotal 12.50 USD\nCash tendered total 20.00").total, "12.50");
  assert.equal(extractReceipt("متجر\nالإجمالي 12.50 دولار\nالمجموع المدفوع 20.00\nالباقي 7.50").total, "12.50");
  assert.equal(extractReceipt("متجر\nالإجمالي 12.50 دولار\nالمجموع نقداً 20.00").total, "12.50");
});
