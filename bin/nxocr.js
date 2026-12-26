#!/usr/bin/env node
/**
 * nxocr <bill.pdf|bill.png|bill.jpg> [more files]  -> JSON on stdout
 * Options: --engine auto|paddle|tesseract (default auto), --models <dir>
 */

import { readBill, DEFAULT_MODEL_DIR } from '../src/bill.js'
import { stopTesseract } from '../src/tesseract.js'

const args = process.argv.slice(2)
const option = (name, fallback) => {
    const at = args.indexOf(name)
    if(at === -1) return fallback
    const [, value] = args.splice(at, 2)
    return value
}
const engine = option('--engine', 'auto')
const modelDir = option('--models', DEFAULT_MODEL_DIR)

if(!args.length || !['auto', 'paddle', 'tesseract'].includes(engine)){
    console.error('usage: nxocr <bill.pdf|.png|.jpg> [...] [--engine auto|paddle|tesseract] [--models dir]')
    process.exit(2)
}

let failed = false
const results = []
for(const file of args){
    try {
        results.push(await readBill(file, { engine, modelDir }))
    } catch (error) {
        failed = true
        results.push({ file, error: error.message })
    }
}
await stopTesseract()
console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2))
process.exit(failed ? 1 : 0)
