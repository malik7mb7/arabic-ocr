# Changelog

All notable changes to arabic-ocr are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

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
