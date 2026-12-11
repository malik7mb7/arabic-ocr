# Changelog

All notable changes to arabic-ocr are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.2] - 2026-12-11

### Fixed

- `receipt`: a VAT registration number or a tax invoice number is no longer taken as the tax amount. Tax lines that name a number (<span dir="rtl">رقم</span>, <span dir="rtl">تسجيل</span>, <span dir="rtl">فاتورة</span>, `No.`, `number`, `Reg`, `TRN`, `ID`, `invoice`), subtotals before tax, whole numbers of 7 or more digits and amounts larger than the total are skipped, and the next tax line is tried.
- `receipt`: in `VAT 15% 15.00` the amount is read as the tax. A percent sign before a number now counts only when it touches the number (`%15`), so the amount after a rate is kept. The same fix applies to a total line such as <span dir="rtl">الإجمالي شامل الضريبة 15% 115.00</span>.
- `receipt`: the cash paid and the change (`Total paid`, `Cash`, `Tendered`, `Change`, <span dir="rtl">المدفوع</span>, <span dir="rtl">نقداً</span>, <span dir="rtl">الباقي</span>, <span dir="rtl">المتبقي</span>) are no longer taken as the total.
- `receipt --csv`: when the existing file does not end with a line break, one is added before the new rows, so the first new row is not glued to the last old one.
- `bench` reads receipt fields with the same `--country`, `--currency` and `ARABIC_OCR_COUNTRY` as `receipt`.
- A file error other than a missing file or a refused permission, such as `--out` naming a folder, prints `Cannot use <path>: <code>` and exits 1 instead of a stack trace.
- README: the `--digits` note now says what the code does: with `latin`, <span dir="rtl">٫</span> and <span dir="rtl">٬</span> between digits become `.` and `,`; with `arabic`, only the digits change.

### Changed

- The warning `tax is larger than the total` is replaced by `the tax line holds an amount larger than the total, so no tax was taken; check the numbers`, because such an amount is no longer used as the tax.
- The vendored `src/vendor/arabic-kit/text.js` is now a byte-for-byte copy of arabic-kit v0.1.2, checked by a sha256 test.
- `scripts/readme-check.mjs` and `docs/RELEASE-CHECKLIST.md` updated from repo-starter v0.1.1. Invisible characters in the source are written as escapes.
- CI also runs on macOS, and one Ubuntu job installs the real Tesseract and reads two test images.

## [0.1.1] - 2026-12-11

### Changed

- `receipt`: a plain dirham (<span dir="rtl">درهم</span>, `DH`, `Dhs`) is no longer always read as the UAE dirham (AED). The same word is used for the Moroccan dirham (MAD), so the country decides:
  1. `--country AE` or `--country MA` (or the `country` option of `extractReceipt`), else the `ARABIC_OCR_COUNTRY` environment variable. AE gives AED and MA gives MAD. Other codes are refused.
  2. Without a country, the receipt text is searched for signs of one: the signs <span dir="rtl">د.م.</span> and <span dir="rtl">د.إ</span>, the codes MAD and AED, the phone codes +212 and +971, web addresses ending in `.ma` or `.ae`, and country and city names.
  3. If the signs point to both countries, or there are none, `currency` is `null` and a warning says why. Nothing is guessed.
- Explicit currency signs on the amount (<span dir="rtl">د.إ</span>, <span dir="rtl">د.م.</span>, AED, MAD, <span dir="rtl">درهم إماراتي</span>, <span dir="rtl">درهم مغربي</span>) still give the currency directly, whatever the country.
- The CSV currency cell holds the word as written (such as <span dir="rtl">درهم</span>) when the currency is not settled.

### Added

- `MAD` (Moroccan dirham) as a currency.
- Two fields in the receipt JSON and in the result of `extractReceipt`: `currencyText`, the currency as written in the text (or `null`), and `currencyNote`, which explains how a plain dirham was settled or why it was not (otherwise `null`). The other fields are unchanged.
- `countryMarkers(text)` and `COUNTRIES` in the library.

## [0.1.0] - 2026-12-11

This version was not tagged. Version 0.1.1 followed on the same day.

### Added

- `read`: Arabic text from PNG, JPEG, TIFF, BMP, WebP and GIF images with Tesseract, or with a vision model on a local Ollama or OpenAI-compatible server. Output as text, JSON with word confidences, or a searchable PDF (Tesseract).
- `receipt`: date, shop name, total, tax and currency from a receipt, as JSON or CSV, and rows added to an expense CSV file.
- `clean`: Arabic post-processing for any text: direction marks, presentation forms, spacing, text in visual order, reversed word order, digits and search normalization.
- `bench`: character and word error rates, and receipt-field accuracy, on a folder of images with their true texts.
- `doctor`: checks that Tesseract and its language data, or the model server and model, are ready.
- A made-up test set of 14 images with measured results in `docs/ACCURACY.md`.
- Model servers are limited to addresses on the same machine.
- Ollama cloud models (names ending in `cloud`) and Node.js proxy mode (`NODE_USE_ENV_PROXY` with `HTTP_PROXY`) are refused, so documents are not sent off the machine through them.
- Temporary folders are removed on Ctrl+C and SIGTERM. `ARABIC_OCR_TEMP` chooses the folder, for Windows accounts whose temp path has letters outside A-Z.
