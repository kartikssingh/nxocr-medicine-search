/**
 * Field accuracy, speed and memory of the bill reader on the fake bills in
 * samples/bills (each has a .truth.json). Each engine runs in its own process,
 * so its memory is measured alone. Writes results/ocr.json.
 *
 *   node scripts/bench-ocr.js
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const BILLS = path.join(ROOT, 'samples', 'bills')
const FIELDS = ['name', 'batch', 'expiry', 'qty', 'rate', 'mrp', 'amount']

const same = (field, want, got) => {
    if(got === null || got === undefined) return false
    if(typeof want === 'number') return Math.abs(Number(got) - want) < 0.005
    return String(got).toUpperCase().replace(/\s+/g, ' ').trim() === String(want).toUpperCase().replace(/\s+/g, ' ').trim()
}

/** Score one bill: each wanted line is paired with the read line that agrees on most fields. */
export const score = (truth, bill) => {
    const unused = [...(bill.items || [])]
    let right = 0
    const perField = Object.fromEntries(FIELDS.map((f) => [f, 0]))
    for(const want of truth.items){
        let best = -1, bestRight = -1
        unused.forEach((got, i) => {
            const n = FIELDS.filter((f) => same(f, want[f], got[f])).length
            if(n > bestRight){ bestRight = n; best = i }
        })
        if(best === -1) continue
        const got = unused.splice(best, 1)[0]
        for(const f of FIELDS) if(same(f, want[f], got[f])){ right++; perField[f]++ }
    }
    return {
        fields: truth.items.length * FIELDS.length, right, perField,
        lines: truth.items.length, extraLines: unused.length,
        invoiceNo: bill.invoiceNo === truth.invoiceNo, supplier: bill.supplier === truth.supplier,
    }
}

// ---- child: read every bill with one engine and print the scores ----
if(process.argv[2] === '--child'){
    const engine = process.argv[3]
    const { readBill } = await import('../src/bill.js')
    const { stopTesseract } = await import('../src/tesseract.js')
    const truths = fs.readdirSync(BILLS).filter((f) => f.endsWith('.truth.json')).sort()
        .map((f) => JSON.parse(fs.readFileSync(path.join(BILLS, f), 'utf8')))
        .filter((t) => engine === 'auto' || t.kind !== 'pdf')
    const out = []
    for(const truth of truths){
        const bill = await readBill(path.join(BILLS, truth.file), { engine })
        out.push({ file: truth.file, kind: truth.kind, engine: bill.engine, ms: bill.ms, ...score(truth, bill) })
    }
    await stopTesseract()
    console.log(JSON.stringify({ bills: out, maxRssMB: +(process.resourceUsage().maxRSS / 1024).toFixed(1) }))
    process.exit(0)
}

// ---- parent: one child per engine, then a summary ----
const summarise = (rows) => {
    const sum = (key) => rows.reduce((s, r) => s + r[key], 0)
    const fields = sum('fields'), right = sum('right')
    const perField = Object.fromEntries(FIELDS.map((f) => [f, +(100 * rows.reduce((s, r) => s + r.perField[f], 0) / sum('lines')).toFixed(1)]))
    const ms = rows.map((r) => r.ms).sort((a, b) => a - b)
    return {
        bills: rows.length, lines: sum('lines'), fields, right,
        fieldAccuracy: +(100 * right / fields).toFixed(1), perField,
        extraLines: sum('extraLines'),
        invoiceNoRight: rows.filter((r) => r.invoiceNo).length, supplierRight: rows.filter((r) => r.supplier).length,
        msMedian: ms[Math.floor(ms.length / 2)], msMax: ms.at(-1),
    }
}

const result = { machine: { cpu: os.cpus()[0]?.model?.trim(), cores: os.cpus().length, node: process.version }, engines: {} }
for(const engine of ['auto', 'tesseract']){
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', engine], { encoding: 'utf8', maxBuffer: 1 << 26 })
    if(run.status !== 0){ console.error(run.stderr); process.exit(1) }
    const { bills, maxRssMB } = JSON.parse(run.stdout.trim().split('\n').at(-1))
    const byKind = {}
    for(const kind of [...new Set(bills.map((b) => b.kind))]) byKind[kind] = summarise(bills.filter((b) => b.kind === kind))
    result.engines[engine === 'auto' ? 'paddleocr (PDFs read from their text layer)' : 'tesseract (images only)'] = {
        all: summarise(bills), byKind, maxRssMB, perBill: bills.map(({ file, engine: used, ms, right, fields }) => ({ file, engine: used, ms, right, fields })),
    }
}
fs.mkdirSync(path.join(ROOT, 'results'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'results', 'ocr.json'), JSON.stringify(result, null, 2) + '\n')
for(const [name, r] of Object.entries(result.engines)){
    console.log(`${name}: ${r.all.fieldAccuracy}% of ${r.all.fields} fields on ${r.all.bills} bills, median ${r.all.msMedian} ms/bill, peak memory ${r.maxRssMB} MB`)
    for(const [kind, k] of Object.entries(r.byKind)) console.log(`   ${kind.padEnd(6)} ${k.fieldAccuracy}%  (${k.bills} bills, median ${k.msMedian} ms)`)
}
