/**
 * Measures medicine search on the demo list, and the full scan at a larger,
 * synthetic size. Writes results/search.json.
 *
 *   node scripts/bench-search.js
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MedicineIndex, embed, DIM } from '../src/embed.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'medicines.json'), 'utf8'))

// Seeded randomness so the numbers repeat.
let seed = 42
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/** One typing slip in the brand word: drop, swap, replace or double a letter. */
const typo = (word) => {
    const i = 1 + Math.floor(random() * (word.length - 2))
    switch(Math.floor(random() * 4)){
        case 0: return word.slice(0, i) + word.slice(i + 1)
        case 1: return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2)
        case 2: return word.slice(0, i) + LETTERS[Math.floor(random() * 26)] + word.slice(i + 1)
        default: return word.slice(0, i) + word[i] + word.slice(i)
    }
}

const t0 = performance.now()
const index = MedicineIndex.build(items)
const buildMs = performance.now() - t0

// 1. Misspelt names: is the intended medicine first, or in the top 5?
let top1 = 0, top5 = 0
const queries = items.map((m) => {
    const [brand, ...rest] = m.name.split(' ')
    return { target: m.id, text: [typo(brand.toLowerCase()), ...rest].join(' ') }
})
const q0 = performance.now()
for(const q of queries){
    const results = index.search(q.text, { limit: 5 })
    if(results[0]?.id === q.target) top1++
    if(results.some((r) => r.id === q.target)) top5++
}
const perQueryMs = (performance.now() - q0) / queries.length

// 2. Similar medicines: of the 5 nearest to each medicine, how many share its molecule?
let sameMolecule = 0
for(let row = 0; row < items.length; row++){
    for(const r of index.similarTo(row, { limit: 5 })) if(r.generic === items[row].generic) sameMolecule++
}

// 3. The scan alone at 41,607 rows of random int8 vectors (no real medicines).
const SYNTHETIC_ROWS = 41_607
const synthetic = new Int8Array(SYNTHETIC_ROWS * DIM)
for(let i = 0; i < synthetic.length; i++) synthetic[i] = Math.floor(random() * 255) - 127
const big = new MedicineIndex(Array.from({ length: SYNTHETIC_ROWS }, (_, i) => ({ id: `S${i}` })), synthetic)
const probe = embed('paracetamol 650 mg tablet')
for(let i = 0; i < 5; i++) big.nearest(probe) // warm up
const runs = 50
const s0 = performance.now()
for(let i = 0; i < runs; i++) big.nearest(probe, { limit: 10 })
const syntheticMs = (performance.now() - s0) / runs

const result = {
    medicines: items.length,
    dimensions: DIM,
    vectorBytes: index.bytes,
    buildMs: +buildMs.toFixed(1),
    misspeltQueries: queries.length,
    top1: +(100 * top1 / queries.length).toFixed(1),
    top5: +(100 * top5 / queries.length).toFixed(1),
    searchMsPerQuery: +perQueryMs.toFixed(3),
    similarSameMoleculeAt5: +(100 * sameMolecule / (items.length * 5)).toFixed(1),
    synthetic: { rows: SYNTHETIC_ROWS, vectorMB: +(synthetic.byteLength / 1e6).toFixed(2), fullScanMs: +syntheticMs.toFixed(2) },
    rssMB: +(process.memoryUsage().rss / 1e6).toFixed(1),
    node: process.version,
    cpu: (await import('node:os')).cpus()[0]?.model?.trim(),
}

fs.mkdirSync(path.join(ROOT, 'results'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'results', 'search.json'), JSON.stringify(result, null, 2) + '\n')
console.log(result)
