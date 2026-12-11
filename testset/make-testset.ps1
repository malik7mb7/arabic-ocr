# Renders the made-up Arabic test set into PNG images, with one ground-truth file per image.
# Windows only: it uses System.Drawing, which shapes Arabic letters correctly through the Windows text engine,
# and fonts that ship with Windows. Run it from any folder with PowerShell 7:
#   pwsh testset/make-testset.ps1
# Every text below is invented for this test set. None of it comes from a real person, shop or document.

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $here "images"
New-Item -ItemType Directory -Force $out | Out-Null

$samples = @(
  @{ id = "01-sentence-arial"; font = "Arial"; size = 28; lines = @("تفتح المكتبة العامة أبوابها يوميا من الساعة التاسعة صباحا حتى الخامسة مساء.") },
  @{ id = "02-sentence-tahoma"; font = "Tahoma"; size = 26; lines = @("يتعلم الطلاب في هذا الفصل كتابة الرسائل الرسمية وترتيب الأفكار بوضوح.") },
  @{ id = "03-paragraph-times"; font = "Times New Roman"; size = 30; lines = @(
      "انطلقت القافلة من المدينة عند الفجر،",
      "وسارت بين التلال حتى بلغت الوادي الأخضر،",
      "فاستراح المسافرون قرب النبع قبل أن يكملوا الطريق."
    ) },
  @{ id = "04-paragraph-traditional"; font = "Traditional Arabic"; size = 34; lines = @(
      "الكتاب صديق لا يمل، يرافقك في السفر والإقامة،",
      "ويفتح لك أبوابا من المعرفة لم تكن تعرفها."
    ) },
  @{ id = "05-indic-digits"; font = "Arial"; size = 28; lines = @("رقم الطلب ٤٥٨٢٧ بتاريخ ١٥/٠٣/٢٠٢٦ والمبلغ ١٢٫٥٠٠ دينار.") },
  @{ id = "06-latin-digits"; font = "Tahoma"; size = 26; lines = @("موعد الاجتماع القادم 2026-04-12 في القاعة رقم 7 الساعة 10:30.") },
  @{ id = "07-mixed-english"; font = "Arial"; size = 26; lines = @("يقبل النظام ملفات PDF وصور PNG بحجم أقصاه 20 MB لكل ملف.") },
  @{ id = "08-diacritics"; font = "Traditional Arabic"; size = 40; lines = @("العِلْمُ نُورٌ وَالجَهْلُ ظَلامٌ") },
  @{ id = "09-receipt-jod"; font = "Arial"; size = 24; lines = @(
      "مخبز المثال",
      "التاريخ: 14/02/2026",
      "خبز عربي 2 × 0.500 = 1.000",
      "كعك بالسمسم 3 × 0.750 = 2.250",
      "المجموع الفرعي: 3.250",
      "ضريبة المبيعات 16%: 0.520",
      "الإجمالي: 3.770 دينار"
    ) },
  @{ id = "10-receipt-sar-indic"; font = "Tahoma"; size = 24; lines = @(
      "مكتبة النموذج للقرطاسية",
      "التاريخ: ٠٣/٠٧/٢٠٢٦",
      "دفتر ملاحظات ١ × ١٥٫٠٠",
      "أقلام ملونة ٢ × ٧٫٥٠",
      "ضريبة القيمة المضافة ١٥٪: ٤٫٥٠",
      "الإجمالي: ٣٤٫٥٠ ريال"
    ) },
  @{ id = "11-small-font"; font = "Arial"; size = 14; lines = @(
      "تُستخدم هذه الصورة لقياس القراءة عندما يكون الخط صغيرا،",
      "كما يحدث في الحواشي والإيصالات المطبوعة بطابعات حرارية."
    ) },
  @{ id = "12-noisy-rotated"; font = "Simplified Arabic"; size = 30; rotate = 1.5; noise = 0.03; lines = @(
      "هذه صفحة ممسوحة ضوئيا بجودة متوسطة،",
      "فيها نقاط عشوائية وميل خفيف في السطور."
    ) },
  @{ id = "13-noisy-receipt"; font = "Arial"; size = 24; rotate = -1.0; noise = 0.02; lines = @(
      "صيدلية العينة",
      "التاريخ: 2026-05-09",
      "المجموع الفرعي: 8.000",
      "ضريبة المبيعات: 0.320",
      "المجموع: 8.320 دينار"
    ) },
  @{ id = "14-majalla"; font = "Sakkal Majalla"; size = 38; lines = @("تشرق الشمس على الحقول فتلمع قطرات الندى فوق أوراق الزيتون.") }
)

$rng = New-Object System.Random 20261211
$manifest = @()

foreach ($s in $samples) {
  $font = New-Object System.Drawing.Font($s.font, [single]$s.size, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  if ($font.Name -ne $s.font) { throw "Font not installed: $($s.font)" }
  $fmt = New-Object System.Drawing.StringFormat([System.Drawing.StringFormatFlags]::DirectionRightToLeft)
  $probe = New-Object System.Drawing.Bitmap 10, 10
  $pg = [System.Drawing.Graphics]::FromImage($probe)
  $lineH = [math]::Ceiling($font.GetHeight($pg) * 1.25)
  $maxW = 0
  foreach ($l in $s.lines) { $w = $pg.MeasureString($l, $font, 100000, $fmt).Width; if ($w -gt $maxW) { $maxW = $w } }
  $pg.Dispose(); $probe.Dispose()
  $pad = 40
  $W = [int]([math]::Ceiling($maxW) + 2 * $pad)
  $H = [int]($lineH * $s.lines.Count + 2 * $pad)

  $bmp = New-Object System.Drawing.Bitmap $W, $H
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::White)
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  if ($s.rotate) {
    $g.TranslateTransform($W / 2, $H / 2)
    $g.RotateTransform([single]$s.rotate)
    $g.TranslateTransform(-$W / 2, -$H / 2)
  }
  $y = $pad
  foreach ($l in $s.lines) {
    $rect = New-Object System.Drawing.RectangleF([single]$pad, [single]$y, [single]($W - 2 * $pad), [single]$lineH)
    $g.DrawString($l, $font, [System.Drawing.Brushes]::Black, $rect, $fmt)
    $y += $lineH
  }
  $g.Dispose()

  if ($s.noise) {
    $count = [int]($W * $H * $s.noise)
    for ($i = 0; $i -lt $count; $i++) {
      $x = $rng.Next(0, $W); $yy = $rng.Next(0, $H)
      $v = $rng.Next(0, 2) * 255
      $bmp.SetPixel($x, $yy, [System.Drawing.Color]::FromArgb($v, $v, $v))
    }
  }

  # Store as 8-bit grayscale-looking PNG (System.Drawing writes 32-bit; the files stay small because they are mostly white).
  $png = Join-Path $out "$($s.id).png"
  $bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()

  $gt = Join-Path $out "$($s.id).gt.txt"
  [System.IO.File]::WriteAllText($gt, (($s.lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))

  $manifest += [ordered]@{ id = $s.id; font = $s.font; sizePx = $s.size; rotateDeg = ($s.rotate ?? 0); noise = ($s.noise ?? 0); lines = $s.lines.Count }
}

$json = ConvertTo-Json -InputObject $manifest -Depth 4
[System.IO.File]::WriteAllText((Join-Path $here "manifest.json"), $json.Replace("`r`n", "`n") + "`n", (New-Object System.Text.UTF8Encoding $false))
Write-Output "Wrote $($samples.Count) images to $out"
