# Test set

14 small images of Arabic text, made on a computer, with the true text of each one. `arabic-ocr bench` uses them to measure accuracy; the results are in [docs/ACCURACY.md](../docs/ACCURACY.md).

Every text here is invented for this test set. The shop names, dates and amounts do not belong to any real person, shop or document.

## Files

| File | What it is |
|---|---|
| `images/<id>.png` | The image |
| `images/<id>.gt.txt` | The true text, one line per printed line, UTF-8 |
| `images/<id>.fields.json` | For the three receipts: the fields `receipt` should find |
| `manifest.json` | Font, size in pixels, tilt and noise of each image |
| `make-testset.ps1` | The script that draws the images |

## What the images cover

| Images | What they test |
|---|---|
| 01, 02, 14 | One clean printed sentence (Arial, Tahoma, Sakkal Majalla) |
| 03, 04 | Paragraphs of several lines (Times New Roman, Traditional Arabic) |
| 05, 10 | Arabic-Indic digits (٠-٩) and the Arabic decimal sign |
| 06 | Western digits, a year-first date and a time |
| 07 | English words inside an Arabic sentence |
| 08 | Full diacritics |
| 09, 10, 13 | Receipts in dinar and riyal |
| 11 | Small text (14 pixels) |
| 12, 13 | Random dots and a slight tilt, like a poor scan |

## Making the images again

The script runs on Windows only. It uses System.Drawing, which shapes Arabic letters with the Windows text engine, and fonts that come with Windows.

```powershell
pwsh testset/make-testset.ps1
```

The noise uses a fixed seed, so the same images come out each time on the same Windows version. Font updates can change a few pixels.

To measure on your own documents, make a folder with `name.png` and `name.gt.txt` pairs (and `name.fields.json` for receipts), and run `arabic-ocr bench <folder>`.
