# Accuracy

These numbers come from the made-up test set in [testset/](../testset/README.md): 14 images of invented Arabic text, rendered on a computer.
They are clean, sharp images, so they show the best case. Real phone photos and old scans will do worse.
Run `npm run bench` (or `arabic-ocr bench testset/images`) to measure your own setup.

## How to read the numbers

- **CER** (character error rate): edits needed to turn the output into the true text, divided by the length of the true text. 0 is perfect. It can pass 100% when the engine adds text that is not there.
- **WER** (word error rate): the same, counted in words.
- **Normalized**: both texts first go through arabic-kit's `normalize` (no diacritics or tatweel, one form of alef and yaa) and digits become 0-9. This shows the errors that matter for searching.
- **Fields right**: for the three receipts, how many of date, shop name, total, tax and currency `receipt` found correctly. A field that is not found counts as wrong.
- Line breaks and runs of spaces are not counted as errors. The totals in the **All** row are counted over all characters (and words) of the set, not averaged per image.
- **What is scored** is the recognized text after the same cleaning as `read`: direction marks removed, presentation forms turned into letters, spacing tidied and reversed text repaired, then `--normalize` and `--digits` when they are given. These runs used the defaults, so no `--normalize` and no `--digits`. The true texts go through the same first steps (not `--normalize` or `--digits`) before the comparison.
- **Samples left out:** a sample whose `.gt.txt` is empty, and an image type the engine does not take, are skipped and listed. None was skipped here.

## What was measured

Measured on 2026-12-11 on Windows 11 with Node.js 24.16.0, an Intel Core i7-12700F processor and an NVIDIA GeForce RTX 4060 (8 GB). After the changes to reversed-text detection and receipt rules, all five settings were measured again: every error rate and every receipt field came out the same. The times below are from the first run.

| Engine | Version | Language data |
|---|---|---|
| Tesseract | 5.5.3 (Windows build `tesseract-ocr-w64-setup-5.5.3.20260724.exe`, from the tesseract-ocr GitHub release, SHA-256 `bee9e343…70ae4`), Leptonica 1.87.0 | `ara.traineddata` from tessdata_best (SHA-256 `ab9d157d…35896`) and from tessdata_fast (SHA-256 `e3206d3d…e729`); `eng.traineddata` from tessdata_best (SHA-256 `8280aed0…66ba`) |
| Ollama | 0.40.21 (`ollama-windows-amd64.zip`) | Model `qwen2.5vl:7b` (Q4_K_M, digest `5ced39df…11cc`), temperature 0, seed 42 |

Times are wall-clock milliseconds per image on that machine. The first image of the vision model includes loading the model into memory.

## Summary

| Engine and settings | CER % | WER % | CER % normalized | Receipt fields right | Total time for 14 images |
|---|---:|---:|---:|---:|---:|
| Tesseract, tessdata_best, `ara`, psm 6 (the default) | 12.5 | 27.8 | 11.2 | 8 of 15 | 2.4 s |
| Tesseract, tessdata_fast, `ara`, psm 6 | 18.7 | 32.8 | 17.7 | 7 of 15 | 1.2 s |
| Tesseract, tessdata_best, `ara+eng`, psm 6 | 17.1 | 27.8 | 15.5 | 8 of 15 | 4.4 s |
| Tesseract, tessdata_best, `ara`, psm 3 | 17.0 | 33.3 | 15.8 | 8 of 15 | 2.2 s |
| qwen2.5vl:7b via Ollama | 7.4 | 13.6 | 6.6 | 14 of 15 | 46.9 s |

## What the numbers say

- **Clean printed sentences are read well by both.** Samples 01, 02 and 14 are perfect with Tesseract.
- **Tesseract is weak on Arabic-Indic digits (٠-٩).** Samples 05 and 10 have about a third of their characters wrong; `٤٥٨٢٧` came out as `5/871`. The vision model did better but still made up a wrong date in sample 10, which `receipt` then could not read (it leaves the field empty rather than guessing).
- **English words inside Arabic need `--lang ara+eng`.** With `ara` alone, "PDF" and "PNG" turn into noise (sample 07, 17.9%). But `ara+eng` made other samples worse: Tesseract then reads some hard Arabic words as Latin letters (sample 08 went from 21.9% to 87.5%). That is why `ara` is the default.
- **psm 6 (one block of text) beat psm 3 (automatic layout)** on these single-block images. Use `--psm 3` for pages with several columns.
- **Diacritics** (sample 08): Tesseract drops or confuses most of them. The vision model left all of them out, which is why its exact CER is 34.4% but its normalized CER is 0.
- **Noise and a small tilt** (samples 12 and 13) cost Tesseract a lot (17.6% and 30.6%). The vision model read both perfectly.
- **The vision model can write a line with its words in reverse order** (sample 14: every word right, order reversed, 75.9%). `--reversed words` repairs such a line, but it cannot be detected automatically, so look at the output.
- **The vision model is slower.** Its 46.9 s total includes 21.6 s for loading the model on the first image; after that it took about 2 s per image, about 11 times as long as Tesseract. A later run on the CPU alone took about 30 s per image, with the same results. It needs a GPU to be practical, and can invent text that is not in the image. Tesseract only reports what it sees, with a confidence for each word.

## Problems found while measuring, and what arabic-ocr does about them

| Problem | Seen in | What arabic-ocr does |
|---|---|---|
| Tesseract puts invisible direction marks (U+200E, U+200F) around numbers | samples 05 and 10 (and 07 with `ara+eng`) | Removed by default |
| Tesseract writes a year-first date like `2026-04-12` as `12-04-2026` | samples 06, 13 | Nothing can be repaired safely, but `receipt` reads both orders as the same date, so the date field is still right |
| The text layer of Tesseract's searchable PDF comes out in visual (reversed) order when extracted with pypdf 7.3.1 | `--format pdf` output | `arabic-ocr clean` detects such text and turns it around (`--reversed auto`, the default). Other PDF readers were not checked |
| A vision model writes a line with the words in reverse order | sample 14 | `--reversed words`, by hand |
| A vision model writes the Arabic decimal sign `٫` as a comma (`١٢,٥٠٠ دينار`) | sample 05 | `receipt` reads a comma before three digits as a decimal sign for dinar, rial omani and other three-decimal currencies |

## Full results

### Tesseract, tessdata_best, `ara`, psm 6 (default)

| Sample | CER % | WER % | CER % (normalized) | WER % (normalized) | Time ms |
|---|---:|---:|---:|---:|---:|
| 01-sentence-arial | 0 | 0 | 0 | 0 | 161 |
| 02-sentence-tahoma | 0 | 0 | 0 | 0 | 183 |
| 03-paragraph-times | 1.6 | 9.5 | 1.6 | 9.5 | 271 |
| 04-paragraph-traditional | 3.4 | 12.5 | 3.4 | 12.5 | 155 |
| 05-indic-digits | 32.7 | 37.5 | 20 | 37.5 | 138 |
| 06-latin-digits | 9.8 | 10 | 9.8 | 10 | 163 |
| 07-mixed-english | 17.9 | 25 | 17.9 | 25 | 146 |
| 08-diacritics | 21.9 | 75 | 14.3 | 50 | 95 |
| 09-receipt-jod | 5.1 | 17.9 | 5.1 | 17.9 | 233 |
| 10-receipt-sar-indic | 34.5 | 56.5 | 32.4 | 56.5 | 250 |
| 11-small-font | 4.5 | 23.5 | 3.6 | 17.6 | 149 |
| 12-noisy-rotated | 17.6 | 38.5 | 14.9 | 38.5 | 151 |
| 13-noisy-receipt | 30.6 | 107.7 | 30.6 | 107.7 | 165 |
| 14-majalla | 0 | 0 | 0 | 0 | 136 |
| **All 14** | **12.5** | **27.8** | **11.2** | **26.8** | 2396 |

| Receipt | Fields right | Wrong |
|---|---:|---|
| 09-receipt-jod | 5 of 5 | - |
| 10-receipt-sar-indic | 2 of 5 | date: none (expected 2026-07-03); total: 2.0 (expected 34.50); tax: 0 (expected 4.50) |
| 13-noisy-receipt | 1 of 5 | merchant: ضيلية الميئة: .. (expected صيدلية العينة); total: 320 (expected 8.320); tax: none (expected 0.320); currency: none (expected JOD) |
| **All** | **8 of 15** | |

### Tesseract, tessdata_fast, `ara`, psm 6

| Sample | CER % | WER % | CER % (normalized) | WER % (normalized) | Time ms |
|---|---:|---:|---:|---:|---:|
| 01-sentence-arial | 0 | 0 | 0 | 0 | 88 |
| 02-sentence-tahoma | 0 | 0 | 0 | 0 | 83 |
| 03-paragraph-times | 29.9 | 33.3 | 29.9 | 33.3 | 87 |
| 04-paragraph-traditional | 2.3 | 12.5 | 2.3 | 12.5 | 82 |
| 05-indic-digits | 29.1 | 37.5 | 16.4 | 37.5 | 76 |
| 06-latin-digits | 9.8 | 10 | 9.8 | 10 | 78 |
| 07-mixed-english | 19.6 | 25 | 19.6 | 25 | 79 |
| 08-diacritics | 18.8 | 75 | 4.8 | 25 | 62 |
| 09-receipt-jod | 5.1 | 17.9 | 5.1 | 17.9 | 118 |
| 10-receipt-sar-indic | 34.5 | 47.8 | 34.5 | 47.8 | 117 |
| 11-small-font | 8.1 | 29.4 | 7.3 | 29.4 | 80 |
| 12-noisy-rotated | 60.8 | 100 | 59.5 | 100 | 72 |
| 13-noisy-receipt | 35.7 | 92.3 | 35.7 | 92.3 | 85 |
| 14-majalla | 0 | 0 | 0 | 0 | 79 |
| **All 14** | **18.7** | **32.8** | **17.7** | **31.8** | 1186 |

| Receipt | Fields right | Wrong |
|---|---:|---|
| 09-receipt-jod | 5 of 5 | - |
| 10-receipt-sar-indic | 2 of 5 | date: none (expected 2026-07-03); total: 5.61 (expected 34.50); tax: 5600 (expected 4.50) |
| 13-noisy-receipt | 0 of 5 | date: none (expected 2026-05-09); merchant: none (expected صيدلية العينة); total: none (expected 8.320); tax: none (expected 0.320); currency: none (expected JOD) |
| **All** | **7 of 15** | |

### Tesseract, tessdata_best, `ara+eng`, psm 6

| Sample | CER % | WER % | CER % (normalized) | WER % (normalized) | Time ms |
|---|---:|---:|---:|---:|---:|
| 01-sentence-arial | 0 | 0 | 0 | 0 | 225 |
| 02-sentence-tahoma | 0 | 0 | 0 | 0 | 224 |
| 03-paragraph-times | 1.6 | 9.5 | 1.6 | 9.5 | 328 |
| 04-paragraph-traditional | 5.7 | 12.5 | 5.7 | 12.5 | 387 |
| 05-indic-digits | 32.7 | 37.5 | 21.8 | 37.5 | 357 |
| 06-latin-digits | 9.8 | 10 | 9.8 | 10 | 255 |
| 07-mixed-english | 0 | 0 | 0 | 0 | 310 |
| 08-diacritics | 87.5 | 100 | 85.7 | 100 | 210 |
| 09-receipt-jod | 3.2 | 10.7 | 3.2 | 10.7 | 394 |
| 10-receipt-sar-indic | 35.3 | 65.2 | 32.4 | 65.2 | 471 |
| 11-small-font | 9.9 | 23.5 | 9.1 | 23.5 | 330 |
| 12-noisy-rotated | 33.8 | 46.2 | 33.8 | 46.2 | 331 |
| 13-noisy-receipt | 57.1 | 115.4 | 57.1 | 115.4 | 359 |
| 14-majalla | 0 | 0 | 0 | 0 | 230 |
| **All 14** | **17.1** | **27.8** | **15.5** | **27.8** | 4411 |

| Receipt | Fields right | Wrong |
|---|---:|---|
| 09-receipt-jod | 5 of 5 | - |
| 10-receipt-sar-indic | 2 of 5 | date: none (expected 2026-07-03); total: 2.0 (expected 34.50); tax: 0 (expected 4.50) |
| 13-noisy-receipt | 1 of 5 | merchant: gia (expected صيدلية العينة); total: 8.000 (expected 8.320); tax: none (expected 0.320); currency: none (expected JOD) |
| **All** | **8 of 15** | |

### Tesseract, tessdata_best, `ara`, psm 3

| Sample | CER % | WER % | CER % (normalized) | WER % (normalized) | Time ms |
|---|---:|---:|---:|---:|---:|
| 01-sentence-arial | 18.7 | 33.3 | 18.7 | 33.3 | 149 |
| 02-sentence-tahoma | 0 | 0 | 0 | 0 | 147 |
| 03-paragraph-times | 1.6 | 9.5 | 1.6 | 9.5 | 206 |
| 04-paragraph-traditional | 36.8 | 81.3 | 36.8 | 81.3 | 196 |
| 05-indic-digits | 32.7 | 37.5 | 20 | 37.5 | 137 |
| 06-latin-digits | 9.8 | 10 | 9.8 | 10 | 133 |
| 07-mixed-english | 19.6 | 25 | 19.6 | 25 | 134 |
| 08-diacritics | 21.9 | 75 | 14.3 | 50 | 93 |
| 09-receipt-jod | 5.7 | 17.9 | 5.7 | 17.9 | 247 |
| 10-receipt-sar-indic | 34.5 | 56.5 | 32.4 | 56.5 | 230 |
| 11-small-font | 4.5 | 23.5 | 3.6 | 17.6 | 136 |
| 12-noisy-rotated | 13.5 | 46.2 | 12.2 | 46.2 | 142 |
| 13-noisy-receipt | 42.9 | 69.2 | 42.9 | 69.2 | 143 |
| 14-majalla | 0 | 0 | 0 | 0 | 144 |
| **All 14** | **17** | **33.3** | **15.8** | **32.3** | 2237 |

| Receipt | Fields right | Wrong |
|---|---:|---|
| 09-receipt-jod | 5 of 5 | - |
| 10-receipt-sar-indic | 2 of 5 | date: none (expected 2026-07-03); total: 2.0 (expected 34.50); tax: 0 (expected 4.50) |
| 13-noisy-receipt | 1 of 5 | date: none (expected 2026-05-09); merchant: none (expected صيدلية العينة); total: 320 (expected 8.320); currency: none (expected JOD) |
| **All** | **8 of 15** | |

### qwen2.5vl:7b via Ollama

| Sample | CER % | WER % | CER % (normalized) | WER % (normalized) | Time ms |
|---|---:|---:|---:|---:|---:|
| 01-sentence-arial | 0 | 0 | 0 | 0 | 21608 |
| 02-sentence-tahoma | 0 | 0 | 0 | 0 | 1467 |
| 03-paragraph-times | 0 | 0 | 0 | 0 | 1890 |
| 04-paragraph-traditional | 0 | 0 | 0 | 0 | 1847 |
| 05-indic-digits | 20 | 50 | 20 | 50 | 2187 |
| 06-latin-digits | 0 | 0 | 0 | 0 | 1639 |
| 07-mixed-english | 0 | 0 | 0 | 0 | 1478 |
| 08-diacritics | 34.4 | 100 | 0 | 0 | 1238 |
| 09-receipt-jod | 0 | 0 | 0 | 0 | 3133 |
| 10-receipt-sar-indic | 11.5 | 26.1 | 11.5 | 26.1 | 3272 |
| 11-small-font | 6.3 | 17.6 | 6.4 | 17.6 | 1837 |
| 12-noisy-rotated | 0 | 0 | 0 | 0 | 1701 |
| 13-noisy-receipt | 0 | 0 | 0 | 0 | 2171 |
| 14-majalla | 75.9 | 100 | 75.9 | 100 | 1449 |
| **All 14** | **7.4** | **13.6** | **6.6** | **11.6** | 46917 |

| Receipt | Fields right | Wrong |
|---|---:|---|
| 09-receipt-jod | 5 of 5 | - |
| 10-receipt-sar-indic | 4 of 5 | date: none (expected 2026-07-03) |
| 13-noisy-receipt | 5 of 5 | - |
| **All** | **14 of 15** | |

## Published results on real documents

For a much larger and harder comparison, see KITAB-Bench (Heakl et al., Findings of ACL 2025, [arXiv:2502.14949](https://arxiv.org/abs/2502.14949)), table 6. On its Arabic OCR set, the CER (as a ratio, 1.0 = 100%) was 0.54 for Tesseract, 0.58 for EasyOCR, 0.79 for PaddleOCR, 4.95 for Surya, 1.20 for Qwen2.5-VL-7B, and 0.13 to 0.31 for the closed cloud models it tested. Those images are real documents, so the error rates are much higher than here.
