import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBill, DEFAULT_MODEL_DIR } from '../src/bill.js'
import { stopTesseract } from '../src/tesseract.js'

const BILLS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'samples', 'bills')
const truth = (name) => JSON.parse(fs.readFileSync(path.join(BILLS, name.replace(/\.\w+$/, '.truth.json')), 'utf8'))
const hasModels = fs.existsSync(path.join(DEFAULT_MODEL_DIR, 'rec.onnx'))

after(stopTesseract)

const expectBill = (bill, want) => {
    assert.equal(bill.invoiceNo, want.invoiceNo)
    assert.equal(bill.supplier, want.supplier)
    assert.deepEqual(bill.items, want.items)
}

test('a PDF bill is read from its text layer, exactly', async () => {
    const bill = await readBill(path.join(BILLS, 'bill-04-add.pdf'))
    assert.equal(bill.engine, 'pdf-text')
    expectBill(bill, truth('bill-04-add.pdf'))
})

test('a scanned bill is read with PaddleOCR', { skip: !hasModels && 'models not installed (npm run models)' }, async () => {
    const bill = await readBill(path.join(BILLS, 'bill-05-bspa.png'), { engine: 'paddle' })
    assert.equal(bill.engine, 'paddleocr')
    expectBill(bill, truth('bill-05-bspa.png'))
})

test('a photo of a bill, slightly turned and blurred, is read with PaddleOCR', { skip: !hasModels && 'models not installed (npm run models)' }, async () => {
    const bill = await readBill(path.join(BILLS, 'bill-07-bspa.jpg'), { engine: 'paddle' })
    expectBill(bill, truth('bill-07-bspa.jpg'))
})

test('without the PaddleOCR models, auto falls back to Tesseract', async () => {
    const bill = await readBill(path.join(BILLS, 'bill-09-gems.png'), { modelDir: path.join(BILLS, 'no-models-here') })
    assert.equal(bill.engine, 'tesseract')
    assert.match(bill.note, /PaddleOCR unavailable/)
    assert.equal(bill.invoiceNo, truth('bill-09-gems.png').invoiceNo)
    assert.equal(bill.items.length, truth('bill-09-gems.png').items.length)
})

test('asking for PaddleOCR when it cannot load is an error, not a silent fallback', async () => {
    await assert.rejects(readBill(path.join(BILLS, 'bill-09-gems.png'), { engine: 'paddle', modelDir: path.join(BILLS, 'no-models-here') }), /missing/)
})
