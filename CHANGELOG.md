# Changelog

All notable changes to arabic-ocr are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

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
