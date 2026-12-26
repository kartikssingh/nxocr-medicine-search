# nxocr-medicine-search

A small, working demo of two features from my pharmacy software (NxPharma):

1. **NxOCR**: reads a supplier bill (PDF or photo) and returns the items, batch, expiry, quantity and prices as JSON. Photos are read with **PaddleOCR (PP-OCRv4 mobile) on ONNX Runtime**, with **Tesseract** as the fallback.
2. **Medicine search**: finds medicines by name (typos allowed) and finds similar medicines. It uses **256-dimension int8 character n-gram embeddings** and a **full scan**, with no vector database.

This is a clean, standalone rewrite of the methods, written for this demo. It contains no code, rules or data from the private project. All bills and medicines here are made up.

## Quick start

Needs Node.js 20 or newer.

```bash
npm install          # .npmrc skips ONNX Runtime's optional CUDA download
npm run models       # fetches the PP-OCRv4 models (~16 MB) and checks their SHA-256
npm test
```

Read a bill:

```bash
node bin/nxocr.js samples/bills/bill-07-bspa.jpg
node bin/nxocr.js samples/bills/bill-04-add.pdf
node bin/nxocr.js samples/bills/bill-01-add.png --engine tesseract
```

Search medicines:

```bash
node bin/medsearch.js "paracetmol 650"
node bin/medsearch.js --like M0005
```

Example output (from `samples/output/`):

```json
{
  "file": "bill-07-bspa.jpg",
  "engine": "paddleocr",
  "supplier": "Beta Sample Pharma Agencies",
  "invoiceNo": "BSPA/26-27/0191",
  "date": "17/12/2026",
  "items": [
    { "name": "QUIDUCET 300 MG CAPSULE", "batch": "BS9966", "expiry": "09/2029",
      "qty": 20, "rate": 63.65, "mrp": 88.5, "amount": 1273 },
    ...
  ]
}
```

```text
$ node bin/medsearch.js "paracetmol 650"
0.438  M0496  Cyrazen 650 mg Tablet                Paracetamol
0.410  M0221  Exphamid 650 mg Tablet               Paracetamol
0.408  M0166  Dotorcet 650 mg Tablet               Paracetamol
...
```

## How it works

### NxOCR

```mermaid
flowchart LR
    F[Bill file] --> P{PDF?}
    P -- "yes, has text" --> T[pdf.js text + positions]
    P -- "no: photo / scan" --> D[PP-OCRv4 detection<br/>ONNX Runtime]
    D --> R[PP-OCRv4 recognition<br/>CTC decoding]
    R --> S{page slanted?}
    S -- yes --> RS[straighten image,<br/>read again] --> W
    S -- no --> W
    D -. "runtime or models missing" .-> TS[Tesseract]
    TS --> W[words with boxes]
    T --> W
    W --> L[rows, header, columns] --> J[JSON]
```

- **PDFs with a text layer** need no OCR. pdf.js gives every piece of text with its position.
- **Detection** (`src/paddle.js`):
  - The DB model scores every pixel for "inside text".
  - High-scoring pixels are joined into regions.
  - Each region becomes a box, grown back to full size, because DB predicts a shrunk core of each line.
- **Recognition:**
  - Each box is resized to 48 px high and read by the SVTR model.
  - CTC greedy decoding (best character per time step, repeats and blanks removed) gives the text.
  - The time step of each letter gives its position, so a strip is split into words with their own boxes.
- **Straightening:** the median angle between neighbouring words gives the page's slant. Upright boxes cut a slanted line badly, so a slanted photo is turned straight and read again.
- **Layout** (`src/layout.js`):
  - Words are grouped into rows.
  - The row with the most column headings (Product, Batch, Exp, Qty, Rate, MRP, Amount…) sets the columns.
  - Each later row, up to the total, is split by where its words start.
  - Values are cleaned:
    - expiry dates become `MM/YYYY`;
    - letters OCR mistakes for digits are corrected inside numbers (O→0, S→5);
    - spaces the model dropped in a medicine name are put back at clear boundaries (`NODUQUIL40MGTABLET` → `NODUQUIL 40 MG TABLET`).
- **Fallback:** if ONNX Runtime or the models cannot load (or PaddleOCR finds almost nothing), `--engine auto` uses Tesseract. Asking for `--engine paddle` explicitly fails loudly instead.

### Medicine search

`src/embed.js`, about 130 lines:

1. Each medicine's text (name, molecule, form) is split into upper-case words.
2. Each word gives features: the whole word, and its character 3-grams with `^` and `$` marking the ends.
3. Each feature is hashed with **FNV-1a** to one of **256** buckets. A second hash picks a sign of +1 or −1, so features that collide cancel as often as they add.
4. Repeated features are damped (1 + ln n). The vector is scaled to unit length, so a dot product is the cosine similarity.
5. Each component is stored as **int8** (`round(x × 127)`): 256 bytes per medicine, all rows in one contiguous `Int8Array`.
6. A search embeds the query the same way and computes a dot product against **every** row (a full scan), keeping the best few in a small sorted list.

A misspelt name shares most of its 3-grams with the correct one, so it lands near it. Two brands of one molecule share the molecule's words, so "similar to" finds them. At this size a full scan is a fraction of a millisecond, and there is no index to build or keep in step.

## Results on the demo data

Measured with `npm run bench` on an AMD Ryzen 7 7840HS laptop (8 cores, 16 threads), Node 22.23. Raw numbers are in `results/`.

### NxOCR: 12 fake bills, 84 item lines, 588 fields

There are 3 fictional suppliers with different column layouts and date formats. Each supplier has 2 clean PNGs, 1 "photo" JPEG (turned 1.2°, blurred, unevenly lit) and 1 PDF. A field counts only if it matches the answer key exactly.

| Reader | Bills | Field accuracy | Median time per bill | Peak memory (RSS) |
|---|---|---|---|---|
| PaddleOCR (images) + PDF text layer | 12 | **100%** (588 / 588) | 571 ms | 552 MB |
| – clean PNG | 6 | 100% | 571 ms | |
| – photo JPEG | 3 | 100% | 1,107 ms (read twice: straightened) | |
| – PDF | 3 | 100% | 18 ms | |
| Tesseract (images only) | 9 | 91.3% (390 / 427) | 849 ms | 357 MB |
| – clean PNG | 6 | 97.6% | 796 ms | |
| – photo JPEG | 3 | 78.6% | 869 ms | |

Invoice number and supplier were right on 12 of 12 bills with PaddleOCR, and on 9 of 9 with Tesseract. No extra (made-up) lines were produced.

**These fake bills are much easier than real ones:** one clean font, ruled columns and a single small tilt. Real phone photos of bills (curled paper, shadows, stamps, dot-matrix print) score far lower; see the private project's figure below.

### Medicine search: 500 made-up medicines

| Measure | Result |
|---|---|
| Vectors in memory | 500 × 256 bytes = **128 KB** |
| Build all 500 vectors | 14 ms |
| Search with a one-letter typo in the brand (500 queries) | right medicine **first 84.8%**, in **top 5 98.8%** |
| "Similar to": of the 5 nearest, share the molecule | **95.9%** |
| Time per search (full scan of 500) | **0.15 ms** |
| Process memory (RSS) | 72 MB (mostly Node itself) |
| Full scan of 41,607 random int8 vectors (10.65 MB), same code | **10.6 ms** per query |

The last row uses random vectors, not medicines. It only shows how the scan time grows with list size.

## From the private project

These figures come from the private NxPharma code and its test data. They are listed separately and are not reproduced by this demo.

- **Bill photos:** 75.7% of fields correct on the 55 of 56 real bill photos it could read (one was unreadable). These are the shop's own bills, scored against hand-checked answer keys and re-measured on 27 Dec 2026. An earlier run gave 73%.
- **Medicine search:** the catalogue has 41,607 medicines. As 256-dimension int8 vectors that is 41,607 × 256 bytes = 10.65 MB.

## Limitations

- The layout reader expects one item table with a heading row, and values that start under their headings. It does not handle multi-page tables, right-aligned columns far from their heading, or merged cells.
- A photo is straightened only for a small tilt. It is not turned a quarter or half turn, and curl or perspective is not corrected.
- A scanned PDF (pictures only) has no text layer and is rejected. Export the page as an image instead.
- The stock PP-OCRv4 recogniser uses PaddleOCR's Chinese character list and sometimes drops spaces in English text. The reader puts them back only at clear boundaries (letters next to numbers, units, dose forms).
- Detection uses upright boxes, not rotated polygons.
- PaddleOCR takes about 550 MB of memory at its peak here. That is ONNX Runtime plus full-page images; nothing has been tuned for memory.
- Search knows only spelling and shared words. It cannot tell what a medicine treats, and a brand name is matched by its letters, not its meaning.
- The demo bills and medicine list are synthetic. Real data is messier.

## Project layout

```
bin/nxocr.js            CLI: bill file(s) -> JSON
bin/medsearch.js        CLI: search / similar medicines
src/paddle.js           PP-OCRv4 detection + recognition on onnxruntime-node
src/tesseract.js        Tesseract fallback (tesseract.js, bundled English model)
src/pdf.js              text and positions from PDFs (pdf.js)
src/layout.js           words -> rows -> table -> items
src/bill.js             picks the reader, returns the JSON
src/embed.js            n-gram embeddings, int8, full-scan search
data/medicines.json     500 made-up medicines (scripts/make-medicines.js)
samples/bills/          12 fake bills + answer keys (scripts/make-bills.js, needs Chrome)
samples/output/         example outputs
results/                benchmark results (npm run bench)
scripts/                model fetch, data generators, benchmarks
test/                   node:test tests
```

## Credits and licences

| Component | Used for | Licence |
|---|---|---|
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) PP-OCRv4 mobile detection and recognition models, `ppocr_keys_v1.txt` | OCR models | Apache-2.0 |
| [RapidOCR](https://huggingface.co/SWHL/RapidOCR) ONNX conversions of those models | model files (downloaded by `npm run models`, not committed) | Apache-2.0 |
| [onnxruntime-node](https://github.com/microsoft/onnxruntime) | runs the models | MIT |
| [tesseract.js](https://github.com/naptha/tesseract.js), tesseract.js-core | fallback OCR | Apache-2.0 |
| [@tesseract.js-data/eng](https://www.npmjs.com/package/@tesseract.js-data/eng) (package) with [Tesseract's](https://github.com/tesseract-ocr/tessdata) English model | fallback OCR model | MIT (package), Apache-2.0 (model) |
| [pdf.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | PDF text | Apache-2.0 |
| [pngjs](https://github.com/pngjs/pngjs) | PNG decoding | MIT |
| [jpeg-js](https://github.com/jpeg-js/jpeg-js) | JPEG decoding | BSD-3-Clause |

Every package in `package-lock.json` (including those pulled in by the ones above) is MIT, Apache-2.0, ISC, BSD-2/3-Clause or BlueOak-1.0.0. The FNV-1a hash is public domain. `scripts/make-bills.js` uses Google Chrome or Chromium to render the fake bills; Chrome is not needed to run the demo.

## Author

Kartik Singh: https://github.com/kartikssingh · https://www.linkedin.com/in/kartik-singh-25a550376

© 2026 Kartik Singh. All rights reserved, except the third-party components above, which keep their own licences.
