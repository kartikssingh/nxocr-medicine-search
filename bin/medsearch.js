#!/usr/bin/env node
/**
 * medsearch "paracetmol 650"        -> closest medicines to a typed name
 * medsearch --like M0012            -> medicines similar to one in the list
 * Options: --limit N (default 5), --data path/to/medicines.json, --json
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MedicineIndex } from '../src/embed.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
    const at = args.indexOf(name)
    if(at === -1) return fallback
    const [, value] = args.splice(at, 2)
    return value
}
const json = args.includes('--json') && args.splice(args.indexOf('--json'), 1)
const limit = Number(option('--limit', 5))
const like = option('--like', null)
const data = option('--data', path.join(ROOT, 'data', 'medicines.json'))
const query = args.join(' ').trim()

if(!like && !query){
    console.error('usage: medsearch "<medicine name>" | medsearch --like <id>   [--limit N] [--json]')
    process.exit(2)
}

const items = JSON.parse(fs.readFileSync(data, 'utf8'))
const index = MedicineIndex.build(items)

let results
if(like){
    const row = items.findIndex((m) => m.id === like)
    if(row === -1){ console.error(`no medicine with id ${like}`); process.exit(1) }
    results = index.similarTo(row, { limit })
} else {
    results = index.search(query, { limit })
}

if(json){
    console.log(JSON.stringify(results, null, 2))
} else {
    if(like) console.log(`Like ${like}: ${items.find((m) => m.id === like).name} (${items.find((m) => m.id === like).generic})`)
    for(const r of results) console.log(`${r.score.toFixed(3)}  ${r.id}  ${r.name.padEnd(36)} ${r.generic}`)
}
