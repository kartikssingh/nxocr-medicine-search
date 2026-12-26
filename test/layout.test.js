import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseExpiry, parseNumber, respaceName, billFromWords, skewOf } from '../src/layout.js'

test('expiry dates in common bill formats become MM/YYYY', () => {
    assert.equal(parseExpiry('09/28'), '09/2028')
    assert.equal(parseExpiry('9/2028'), '09/2028')
    assert.equal(parseExpiry('SEP-2029'), '09/2029')
    assert.equal(parseExpiry('sep 29'), '09/2029')
    assert.equal(parseExpiry('O9/28'), '09/2028') // O read for 0
    assert.equal(parseExpiry('13/28'), null)
    assert.equal(parseExpiry('batch'), null)
})

test('numbers survive OCR look-alike letters and thousands commas', () => {
    assert.equal(parseNumber('1,273.OO'), 1273)
    assert.equal(parseNumber('3S'), 35)
    assert.equal(parseNumber(''), null)
})

test('spaces dropped by OCR are put back at clear boundaries only', () => {
    assert.equal(respaceName('NODUQUIL40MGTABLET'), 'NODUQUIL 40 MG TABLET')
    assert.equal(respaceName('ZELOOVA 0.1%CREAM'), 'ZELOOVA 0.1% CREAM')
    assert.equal(respaceName('VITAMIN D3 60000 IU CAPSULE'), 'VITAMIN D3 60000 IU CAPSULE')
    assert.equal(respaceName('SIRADOL 10 MG/5 ML SYRUP'), 'SIRADOL 10 MG/5 ML SYRUP')
})

// Lay words out like a bill: each row is [text, x] pairs at a given y.
const page = (rows, slope = 0) => rows.flatMap(([y, cells]) => cells.map(([text, x]) => {
    const w = text.length * 9
    const dy = x * slope
    return { text, x0: x, x1: x + w, y0: y + dy, y1: y + dy + 18, conf: 99 }
}))

const BILL = [
    [20, [['Demo', 40], ['Wholesale', 90], ['Co', 180]]],
    [50, [['Invoice', 40], ['No:', 110], ['DW/0042', 150], ['Date:', 300], ['05/12/2026', 350]]],
    [100, [['Product', 40], ['Batch', 300], ['Exp', 400], ['Qty', 480], ['Rate', 540], ['MRP', 620], ['Amount', 700]]],
    [130, [['TESTOMOL', 40], ['500', 130], ['MG', 165], ['TABLET', 190], ['AB1234', 300], ['06/28', 400], ['10', 480], ['12.50', 540], ['18.00', 620], ['125.00', 700]]],
    [160, [['SAMPLEX', 40], ['SYRUP', 115], ['CD5678', 300], ['JAN-2029', 400], ['3', 480], ['40.00', 540], ['55.00', 620], ['120.00', 700]]],
    [200, [['Grand', 40], ['Total:', 100], ['245.00', 700]]],
]

test('a bill table is read into items', () => {
    const bill = billFromWords(page(BILL))
    assert.equal(bill.supplier, 'Demo Wholesale Co')
    assert.equal(bill.invoiceNo, 'DW/0042')
    assert.equal(bill.date, '05/12/2026')
    assert.deepEqual(bill.items, [
        { name: 'TESTOMOL 500 MG TABLET', batch: 'AB1234', expiry: '06/2028', qty: 10, rate: 12.5, mrp: 18, amount: 125 },
        { name: 'SAMPLEX SYRUP', batch: 'CD5678', expiry: '01/2029', qty: 3, rate: 40, mrp: 55, amount: 120 },
    ])
})

test('a slanted photo is straightened before rows are formed', () => {
    const slope = Math.tan(2 * Math.PI / 180) // 2 degrees
    const words = page(BILL, slope)
    assert.ok(Math.abs(skewOf(words) - Math.atan(slope)) < 0.01)
    assert.equal(billFromWords(words).items.length, 2)
    assert.equal(billFromWords(words).items[1].amount, 120)
})

test('no heading row means no items, not a guess', () => {
    assert.deepEqual(billFromWords(page([[20, [['Just', 10], ['a', 60], ['note', 80]]]])).items, [])
})
