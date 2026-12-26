/**
 * Writes FAKE supplier bills to samples/bills/: HTML laid out three different
 * ways (three fictional distributors), rendered by headless Chrome to
 *   - a clean PNG (like a scan),
 *   - a "photo" JPEG (slightly turned, blurred, unevenly lit),
 *   - a PDF with a text layer.
 * Each bill has a .truth.json with the right answer, for scripts/bench-ocr.js.
 *
 * Needs Google Chrome or Chromium (set CHROME=/path/to/chrome).
 *   node scripts/make-bills.js
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'samples', 'bills')
const medicines = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'medicines.json'), 'utf8'))

let seed = 7
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1))
const pick = (list) => list[Math.floor(random() * list.length)]
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])

const SUPPLIERS = [
    {
        name: 'Alpha Demo Distributors', prefix: 'ADD',
        columns: [['Sr', (l, i) => i + 1], ['Product', (l) => l.name], ['Batch', (l) => l.batch], ['Exp', (l) => `${l.mm}/${String(l.yyyy).slice(2)}`],
            ['Qty', (l) => l.qty], ['MRP', (l) => l.mrp.toFixed(2)], ['Rate', (l) => l.rate.toFixed(2)], ['Amount', (l) => l.amount.toFixed(2)]],
    },
    {
        name: 'Beta Sample Pharma Agencies', prefix: 'BSPA',
        columns: [['Product Name', (l) => l.name], ['HSN', () => '3004'], ['Batch No', (l) => l.batch], ['Expiry', (l) => `${MONTHS[+l.mm - 1]}-${l.yyyy}`],
            ['MRP', (l) => l.mrp.toFixed(2)], ['Qty', (l) => l.qty], ['Rate', (l) => l.rate.toFixed(2)], ['GST%', () => '12'], ['Amount', (l) => l.amount.toFixed(2)]],
    },
    {
        name: 'Gamma Example Medical Supplies', prefix: 'GEMS',
        columns: [['Item Description', (l) => l.name], ['Batch', (l) => l.batch], ['Exp.', (l) => `${l.mm}/${l.yyyy}`], ['Quantity', (l) => l.qty],
            ['Price', (l) => l.rate.toFixed(2)], ['M.R.P', (l) => l.mrp.toFixed(2)], ['Total', (l) => l.amount.toFixed(2)]],
    },
]

const makeLines = () => Array.from({ length: int(5, 9) }, () => {
    const m = pick(medicines)
    const mrp = int(20, 400) + pick([0, 0.5])
    const rate = Math.round(mrp * (0.62 + random() * 0.12) * 100) / 100
    const qty = int(2, 60)
    const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ'
    return {
        name: m.name.toUpperCase(),
        batch: pick(letters.split('')) + pick(letters.split('')) + int(1000, 9999),
        mm: String(int(1, 12)).padStart(2, '0'), yyyy: int(2027, 2029),
        qty, mrp, rate, amount: Math.round(qty * rate * 100) / 100,
    }
})

const html = (supplier, bill, photo) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;background:${photo ? '#8a8378' : '#fff'};font-family:'DejaVu Sans',Arial,sans-serif;color:#111}
  .page{width:1100px;min-height:1500px;margin:${photo ? '40px auto' : '0'};padding:50px 60px;box-sizing:border-box;background:#fff;
        ${photo ? 'transform:rotate(-1.2deg);filter:blur(0.7px) contrast(0.85) brightness(0.97);box-shadow:0 0 30px #0006;' : ''}}
  ${photo ? '.page::after{content:"";position:absolute;inset:0;background:linear-gradient(110deg,#0000 40%,#0002 100%)}.page{position:relative}' : ''}
  h1{font-size:30px;margin:0 0 6px} .meta{font-size:18px;margin:2px 0}
  table{width:100%;border-collapse:collapse;margin-top:30px;font-size:17px}
  th,td{padding:9px 8px;text-align:left;border-bottom:1px solid #bbb;white-space:nowrap} th{border-bottom:2px solid #333}
  .foot{margin-top:24px;font-size:18px}
</style></head><body><div class="page">
  <h1>${esc(supplier.name)}</h1>
  <div class="meta">12 Example Road, Demo City &middot; GSTIN 27ABCDE0000F1Z0 (fake)</div>
  <div class="meta">TAX INVOICE &nbsp; Invoice No: ${esc(bill.invoiceNo)} &nbsp; Date: ${esc(bill.date)}</div>
  <div class="meta">Bill to: Demo Medical Store</div>
  <table><thead><tr>${supplier.columns.map(([h]) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${bill.lines.map((l, i) => `<tr>${supplier.columns.map(([, f]) => `<td>${esc(f(l, i))}</td>`).join('')}</tr>`).join('')}</tbody></table>
  <div class="foot">Grand Total: ${bill.lines.reduce((s, l) => s + l.amount, 0).toFixed(2)}</div>
  <div class="foot">This is a fake bill made for a software demo.</div>
</div></body></html>`

// ---- a tiny Chrome DevTools Protocol client ----
const chromePath = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p))
if(!chromePath){ console.error('Chrome not found; set CHROME=/path/to/chrome'); process.exit(1) }
const port = 9400 + int(0, 500)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nxocr-chrome-'))
const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let target
for(let i = 0; i < 50 && !target; i++){
    await sleep(200)
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page') } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => { ws.onopen = r })
let id = 0
const pending = new Map()
ws.onmessage = (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d.result) }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
await send('Page.enable')

fs.mkdirSync(OUT, { recursive: true })
const KINDS = ['png', 'png', 'photo', 'pdf']
let n = 0
for(const supplier of SUPPLIERS){
    for(const kind of KINDS){
        n++
        const bill = {
            invoiceNo: `${supplier.prefix}/26-27/${String(int(100, 999)).padStart(4, '0')}`,
            date: `${String(int(1, 28)).padStart(2, '0')}/12/2026`,
            lines: makeLines(),
        }
        const file = `bill-${String(n).padStart(2, '0')}-${supplier.prefix.toLowerCase()}`
        const page = html(supplier, bill, kind === 'photo')
        await send('Emulation.setDeviceMetricsOverride', { width: kind === 'photo' ? 1200 : 1100, height: kind === 'photo' ? 1600 : 1500, deviceScaleFactor: 1, mobile: false })
        const htmlFile = path.join(profile, 'bill.html')
        fs.writeFileSync(htmlFile, page)
        await send('Page.navigate', { url: `file://${htmlFile}` })
        await sleep(700)
        let name
        if(kind === 'pdf'){
            const { data } = await send('Page.printToPDF', { printBackground: true, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.3, marginBottom: 0.3, marginLeft: 0.3, marginRight: 0.3 })
            name = `${file}.pdf`
            fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'))
        } else {
            const { data } = await send('Page.captureScreenshot', kind === 'photo' ? { format: 'jpeg', quality: 72 } : { format: 'png' })
            name = `${file}.${kind === 'photo' ? 'jpg' : 'png'}`
            fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'))
        }
        const truth = {
            file: name, kind, supplier: supplier.name, invoiceNo: bill.invoiceNo, date: bill.date,
            items: bill.lines.map((l) => ({ name: l.name, batch: l.batch, expiry: `${l.mm}/${l.yyyy}`, qty: l.qty, rate: l.rate, mrp: l.mrp, amount: l.amount })),
        }
        fs.writeFileSync(path.join(OUT, `${file}.truth.json`), JSON.stringify(truth, null, 1) + '\n')
        console.log('wrote', name)
    }
}
ws.close()
chrome.kill()
await new Promise((r) => chrome.once('exit', r))
await sleep(1000) // Chrome's helper processes finish writing to the profile
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }) } catch { console.warn(`could not remove ${profile}`) }
