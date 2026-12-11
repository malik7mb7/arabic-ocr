// Pull the main fields out of the text of a receipt: date, shop name, total, tax and currency.
// Fixed rules, no model. Every field can be missing; nothing is guessed when the text is unclear.

import { normalize, toLatinDigits } from "./vendor/arabic-kit/text.js";

export const CSV_COLUMNS = Object.freeze(["date", "merchant", "total", "tax", "currency", "file"]);

// Keys are matched on text normalized with arabic-kit (alef forms, taa marbuta and hamza made uniform).
const key = (s) => normalize(s, { taaMarbuta: true, hamza: true }).toLowerCase();
// Latin words must stand alone: "tax" is not in "taxi", "sar" is not in "Nassar".
const latin = (words) => `(?<![a-z])(?:${words})(?![a-z])`;
const TOTAL = new RegExp(`الاجمالي|اجمالي|المجموع الكلي|المبلغ المطلوب|المطلوب|الصافي|${latin("grand total|total|net amount|amount due")}`, "u");
const TOTAL_WEAK = /المجموع|مجموع/u;
// Lines that name a total but hold something else: a subtotal, a count of items, or the cash paid and the change.
const NOT_TOTAL = new RegExp(`الفرعي|فرعي|قبل الضريبه|عدد|الكميه|كميه|المدفوع|مدفوع|نقدا|الباقي|المتبقي|${latin("subtotal|sub-total|sub total|before tax|total items?|items? total|number of items|no\\.? of items|item count|qty|quantity|total pieces|pieces|paid|tendered|cash|change")}`, "u");
// "Tax" alone, or the abbreviation ض.م standing alone (not the end of بيض followed by مزارع).
const TAX = new RegExp(`ضريبه|(?<!\\p{L})ض\\s?\\.?\\s?م(?!\\p{L})|${latin("vat|tax")}`, "u");
// A total that includes tax is the total; "Total VAT" or اجمالي الضريبه is the tax.
// A tax line that holds a number, not an amount: the VAT registration number, the tax invoice number.
const TAX_ID = new RegExp(`رقم|تسجيل|فاتوره|${latin("invoice|no\\.?|number|reg|registration|trn|id")}`, "u");
const INCLUSIVE = new RegExp(`شامل|مع الضريبه|بعد الضريبه|${latin("incl|incl\\.|including|inc|inclusive")}`, "u");
const DATE_HINT = new RegExp(`التاريخ|تاريخ|${latin("date")}`, "u");
const SKIP_MERCHANT = new RegExp(`فاتوره|ايصال|التاريخ|تاريخ|رقم|هاتف|الرقم الضريبي|${latin("receipt|invoice|date|no\\.|tel")}`, "u");

// Currency names, abbreviations, codes and signs, matched on the text as written (hamza kept,
// so د.أ is the Jordanian dinar and د.إ the UAE dirham). Codes must stand alone ("Raed" is not AED).
// A plain "riyal" or "dinar" means the most common one. A plain "dirham" (درهم, DH, Dhs) is used in
// both the UAE (AED) and Morocco (MAD): it gets the code DIRHAM here and is settled by country; see README.
const ABBR = (a, b) => `(?<!\\p{L})${a}\\s?\\.\\s?${b}(?!\\p{L})`;
const code = (c) => `(?<![a-z])${c}(?![a-z])`;
const DIRHAM = "DIRHAM";
const CURRENCIES = [
  ["KWD", `دينار كويتي|${ABBR("د", "ك")}|${code("kwd")}`],
  ["BHD", `دينار بحريني|${ABBR("د", "ب")}|${code("bhd")}`],
  ["IQD", `دينار عراقي|${ABBR("د", "ع")}|${code("iqd")}`],
  ["JOD", `دينار(?: [أا]ردني)?|${ABBR("د", "أ")}|${code("jod")}`],
  ["AED", `درهم [إا]ماراتي|${ABBR("د", "إ")}|${code("aed")}`],
  ["MAD", `درهم مغربي|${ABBR("د", "م")}\\.?|${code("mad")}`],
  [DIRHAM, `دراهم|درهم|${code("dhs?\\.?")}`],
  ["QAR", `ريال قطري|${ABBR("ر", "ق")}|${code("qar")}`],
  ["OMR", `ريال عماني|${ABBR("ر", "ع")}|${code("omr")}`],
  ["SAR", `ريال(?: سعودي)?|${ABBR("ر", "س")}|${code("sar")}`],
  ["EGP", `جنيه(?: مصري)?|${ABBR("ج", "م")}|${code("egp")}`],
  ["USD", `دولار|${code("usd")}|\\$`],
  ["EUR", `يورو|${code("eur")}|€`],
].map(([c, re]) => [c, new RegExp(re, "giu")]);

// The first currency in a text, with its position and length. When two start at the same place, the longer wins.
function matchCurrency(text) {
  const s = String(text).toLowerCase();
  let best = null;
  for (const [c, re] of CURRENCIES) {
    re.lastIndex = 0;
    for (const m of s.matchAll(re)) {
      if (!best || m.index < best.index || (m.index === best.index && m[0].length > best.length)) best = { code: c, index: m.index, length: m[0].length };
    }
  }
  return best;
}

/**
 * The first currency named in a text: { code, index } or null.
 * A plain dirham (درهم, DH, Dhs) has the code null, because it may be AED or MAD.
 */
export function findCurrency(text) {
  const best = matchCurrency(text);
  return best && { code: best.code === DIRHAM ? null : best.code, index: best.index };
}

// Countries that settle a plain dirham, and the signs in a receipt that point to each one.
export const COUNTRIES = Object.freeze(["AE", "MA"]);
const DIRHAM_OF = { AE: "AED", MA: "MAD" };
const COUNTRY_NAME = { AE: "the UAE", MA: "Morocco" };

// Each marker: [country, label for the note or null to show the text as written, pattern, on].
// "key" patterns are matched on the normalized key (diacritics gone; alef, taa marbuta and hamza made
// uniform), "raw" ones on the text in lower case. Names must stand alone, so فاس is not in فاسد.
const word = (w) => `(?<![\\p{L}\\p{N}])(?:${w})(?![\\p{L}\\p{N}])`;
const phone = (cc) => `(?<![\\d+])\\+\\s?\\(?${cc}\\)?(?=[\\s\\d-])`;
const domain = (tld) => `(?<=[a-z0-9-])\\.${tld}(?![a-z0-9-])`;
const MARKERS = [
  ["MA", "د.م.", ABBR("د", "م"), "raw"],
  ["MA", "MAD", code("mad"), "raw"],
  ["MA", "+212", phone("212"), "raw"],
  ["MA", ".ma", domain("ma"), "raw"],
  ["MA", "المملكة المغربية", word("المملكه المغربيه"), "key"],
  ["MA", "المغرب", word("المغرب"), "key"],
  ["MA", "الدار البيضاء", word("الدار البيضاء"), "key"],
  ["MA", "الرباط", word("الرباط"), "key"],
  ["MA", "مراكش", word("مراكش"), "key"],
  ["MA", "فاس", word("فاس"), "key"],
  ["MA", "طنجة", word("طنجه"), "key"],
  ["MA", "أكادير", word("اكادير"), "key"],
  ["MA", "مكناس", word("مكناس"), "key"],
  ["MA", null, word("morocco|royaume du maroc|maroc|casablanca|rabat|marrakech|marrakesh|tanger|tangier|agadir|meknes|meknès|fès|fes|fez"), "raw"],
  ["AE", "د.إ", ABBR("د", "إ"), "raw"],
  ["AE", "AED", code("aed"), "raw"],
  ["AE", "+971", phone("971"), "raw"],
  ["AE", ".ae", domain("ae"), "raw"],
  ["AE", "الإمارات العربية المتحدة", word("الامارات العربيه المتحده"), "key"],
  ["AE", "الإمارات", word("الامارات"), "key"],
  ["AE", "دبي", word("دبي"), "key"],
  ["AE", "أبوظبي", word("ابوظبي|ابو ظبي"), "key"],
  ["AE", "الشارقة", word("الشارقه"), "key"],
  ["AE", "عجمان", word("عجمان"), "key"],
  ["AE", "العين", word("العين"), "key"],
  ["AE", "رأس الخيمة", word("راس الخيمه"), "key"],
  ["AE", "الفجيرة", word("الفجيره"), "key"],
  ["AE", "أم القيوين", word("ام القيوين"), "key"],
  ["AE", null, word("united arab emirates|u\\.a\\.e\\.?|uae|dubai|abu dhabi|sharjah|ajman|al ain|ras al khaimah|fujairah|umm al quwain"), "raw"],
].map(([country, label, re, on]) => ({ country, label, re: new RegExp(re, "u"), on }));

/**
 * The signs of a country in a receipt text: the dirham signs د.م. and د.إ, the codes MAD and AED,
 * phone codes, web addresses, and country and city names. Returns { AE: [...], MA: [...] }.
 */
export function countryMarkers(text) {
  const hits = { AE: [], MA: [] };
  const written = prepare(text);
  const raw = written.toLowerCase();
  const k = key(raw);
  for (const { country, label, re, on } of MARKERS) {
    const m = (on === "raw" ? raw : k).match(re);
    if (!m) continue;
    // Latin names are shown as written; lower case keeps the length, so the position fits.
    const shown = label ?? written.slice(m.index, m.index + m[0].length);
    if (!hits[country].includes(shown)) hits[country].push(shown);
  }
  return hits;
}

/** Check a country code: "AE", "MA" (any case), or null/undefined/"" for none. Returns "AE", "MA" or null. */
export function checkCountry(country) {
  if (country === null || country === undefined || country === "") return null;
  const c = String(country).trim().toUpperCase();
  if (!COUNTRIES.includes(c)) throw new RangeError(`Unknown country: ${country}. Use ${COUNTRIES.join(" or ")}`);
  return c;
}

// Settle a plain dirham: an explicit country first, then the signs in the text. Never a guess.
function settleDirham(written, text, country) {
  if (country) return { currency: DIRHAM_OF[country], note: `"${written}" is read as ${DIRHAM_OF[country]} because the country is ${country}.` };
  const hits = countryMarkers(text);
  const both = `"${written}" may be the UAE dirham (AED) or the Moroccan dirham (MAD)`;
  if (hits.AE.length && hits.MA.length) {
    return { currency: null, note: `${both}, and the text points to both countries (UAE: ${hits.AE.join(", ")}; Morocco: ${hits.MA.join(", ")}). Set the country, AE or MA.` };
  }
  for (const c of COUNTRIES) {
    if (hits[c].length) return { currency: DIRHAM_OF[c], note: `"${written}" is read as ${DIRHAM_OF[c]} from signs of ${COUNTRY_NAME[c]} in the text: ${hits[c].join(", ")}.` };
  }
  return { currency: null, note: `${both}, and the text does not say which country. Set the country, AE or MA.` };
}

// Western digits, and the Arabic decimal (٫), thousands (٬) and comma (، between digits) signs as . and ,
// Each replacement keeps the length, so positions stay the same.
function prepare(text) {
  return toLatinDigits(String(text)).replace(/٫/g, ".").replace(/٬/g, ",").replace(/(?<=\d)،(?=\d)/g, ",");
}

// A number: digits with separators, or groups of three digits split by spaces followed by decimals ("1 250,00").
const NUMBER = /\d{1,3}(?:[ \u00A0\u202F]\d{3})+[.,]\d{1,3}(?!\d)|\d+(?:[.,]\d+)*/g;

// Currencies with 1000 minor units (fils, baisa): "8,320" is then 8.320, not 8320.
const THREE_DECIMALS = new Set(["JOD", "KWD", "BHD", "OMR"]);

/**
 * Read one number written in a receipt. Returns a string like "3.770", or null.
 * With threeDecimals, a single comma before exactly three digits is a decimal sign.
 */
export function parseAmount(raw, { threeDecimals = false } = {}) {
  let s = prepare(raw).trim();
  if (/^\d{1,3}(?:[ \u00A0\u202F]\d{3})+[.,]\d{1,3}$/.test(s)) s = s.replace(/[ \u00A0\u202F]/g, "");
  if (!/^\d+(?:[.,]\d+)*$/.test(s)) return null;
  const dots = (s.match(/\./g) ?? []).length;
  const commas = (s.match(/,/g) ?? []).length;
  const groupsOfThree = (sep) => s.split(sep).slice(1).every((g) => g.length === 3);
  if (dots && commas) {
    // The sign that comes last is the decimal sign.
    const decimal = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    const thousands = decimal === "." ? "," : ".";
    s = s.split(thousands).join("").replace(decimal, ".");
  } else if (commas === 1) {
    // "0,320" and "12,50" are decimals; "1,250" is a thousands sign.
    const [whole, part] = s.split(",");
    s = whole === "0" || part.length !== 3 || threeDecimals ? `${whole}.${part}` : whole + part;
  } else if (commas > 1 || dots > 1) {
    // "1,000,000" and "1.250.000": thousands signs only, every group three digits.
    const sep = commas > 1 ? "," : ".";
    if (!groupsOfThree(sep)) return null;
    s = s.split(sep).join("");
  }
  return s.replace(/^0+(?=\d)/, "");
}

/** Numbers on a line with their positions, leaving out percentages. */
function amountsOn(line, threeDecimals) {
  const out = [];
  const s = prepare(line);
  for (const m of s.matchAll(NUMBER)) {
    // A rate is "15%", "15 %" or "%15". In "VAT 15% 15.00" the second number is the amount: a sign
    // before a number counts only when it touches it.
    const after = s.slice(m.index + m[0].length).trimStart();
    const before = s.slice(0, m.index);
    if (after.startsWith("%") || after.startsWith("٪") || before.endsWith("%") || before.endsWith("٪")) continue;
    const v = parseAmount(m[0], { threeDecimals });
    if (v !== null) out.push({ value: v, index: m.index });
  }
  return out;
}

/** The amount of a line: the number just before the currency, else just after it, else the last number. */
function pickAmount(line, threeDecimals) {
  const nums = amountsOn(line, threeDecimals);
  if (!nums.length) return null;
  const cur = findCurrency(prepare(line));
  if (cur) {
    const before = nums.filter((n) => n.index < cur.index);
    if (before.length) return before[before.length - 1].value;
    return nums[0].value;
  }
  return nums[nums.length - 1].value;
}

function validDate(y, m, d) {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > days) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Find a date on a line. Day-first (14/02/2026) and year-first (2026-02-14). Returns "YYYY-MM-DD" or null.
 * With shortYear, a two-digit year is read too (01/03/26 is 2026-03-01); receipts use it only on a line
 * marked as the date, because short numbers like 3/4/12 are often something else.
 */
export function parseDate(line, { shortYear = false } = {}) {
  const s = toLatinDigits(String(line));
  let m = s.match(/(?<!\d)(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/);
  if (m) {
    const v = validDate(+m[1], +m[2], +m[3]);
    if (v) return v;
  }
  m = s.match(/(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/);
  if (m) return validDate(+m[3], +m[2], +m[1]);
  if (shortYear) {
    m = s.match(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})(?![\d/.-])/);
    if (m) return validDate(2000 + +m[3], +m[2], +m[1]);
  }
  return null;
}

const isTaxTotal = (k) => TAX.test(k) && !INCLUSIVE.test(k);

/**
 * Extract receipt fields from OCR text.
 * Returns { date, merchant, total, tax, currency, currencyText, currencyNote, warnings }.
 * Missing fields are null. `defaultCurrency` is used when the text names no currency.
 * `country` ("AE" or "MA") settles a plain dirham; without it, the text is searched for signs of a country.
 */
export function extractReceipt(text, { defaultCurrency = null, country = null } = {}) {
  country = checkCountry(country);
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const keyed = lines.map((l) => ({ line: l, k: key(l) }));
  const warnings = [];

  let date = null;
  for (const { line } of keyed.filter((x) => DATE_HINT.test(x.k))) {
    date = parseDate(line, { shortYear: true });
    if (date) break;
  }
  if (!date) {
    for (const { line } of keyed) {
      date = parseDate(line);
      if (date) break;
    }
  }

  const all = prepare(lines.join("\n"));
  const found = matchCurrency(all);
  let currency = found?.code ?? defaultCurrency;
  const currencyText = found ? all.slice(found.index, found.index + found.length).trim() : null;
  let currencyNote = null;
  if (found?.code === DIRHAM) {
    ({ currency, note: currencyNote } = settleDirham(currencyText, all, country));
    if (!currency) warnings.push(currencyNote);
  }
  const three = THREE_DECIMALS.has(currency);

  let total = null;
  const candidate = (x) => !NOT_TOTAL.test(x.k) && !isTaxTotal(x.k);
  const strong = keyed.filter((x) => TOTAL.test(x.k) && candidate(x));
  const weak = keyed.filter((x) => !TOTAL.test(x.k) && TOTAL_WEAK.test(x.k) && candidate(x));
  for (const { line } of [...strong.reverse(), ...weak.reverse()]) {
    total = pickAmount(line, three);
    if (total) break;
  }
  if (!total) warnings.push("no total found");

  // The first tax line with a plausible amount. A registration or invoice number, a subtotal before tax,
  // a whole number of 7 or more digits, or an amount larger than the total is not the tax.
  let tax = null;
  let tooLarge = false;
  for (const { line, k } of keyed) {
    if (!TAX.test(k) || TAX_ID.test(k) || NOT_TOTAL.test(k) || ((TOTAL.test(k) || TOTAL_WEAK.test(k)) && INCLUSIVE.test(k))) continue;
    const v = pickAmount(line, three);
    if (!v || /^\d{7,}$/.test(v)) continue;
    if (total && Number(v) > Number(total)) {
      tooLarge = true;
      continue;
    }
    tax = v;
    break;
  }

  let merchant = null;
  for (const { line, k } of keyed) {
    if (/\d/.test(toLatinDigits(line)) || SKIP_MERCHANT.test(k)) continue;
    if ((line.match(/[\p{L}]/gu) ?? []).length < 3) continue;
    merchant = line;
    break;
  }

  if (!tax && tooLarge) warnings.push("the tax line holds an amount larger than the total, so no tax was taken; check the numbers");
  if (!date) warnings.push("no date found");
  return { date, merchant, total, tax, currency, currencyText, currencyNote, warnings };
}

/** One CSV cell: always quoted; a leading = + - @ tab or CR gets a ' so spreadsheets do not run it as a formula. */
export function csvCell(value) {
  let s = value === null || value === undefined ? "" : String(value);
  s = s.replace(/[\r\n]+/g, " ");
  // Spreadsheets may skip leading spaces before a formula, so look past them.
  if (/^[\s\u00A0]*[=+\-@]/.test(s) || /^[\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * A CSV line for one receipt, in CSV_COLUMNS order. When the currency is not settled (a plain
 * dirham with no country), the currency cell holds the word as written, such as درهم, not a code.
 */
export function csvRow(fields) {
  const row = { ...fields, currency: fields.currency ?? fields.currencyText ?? null };
  return CSV_COLUMNS.map((c) => csvCell(row[c])).join(",");
}

export function csvHeader() {
  return CSV_COLUMNS.join(",");
}
