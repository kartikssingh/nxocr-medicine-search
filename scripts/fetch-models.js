/**
 * Puts the stock PaddleOCR PP-OCRv4 mobile models in models/ and checks each
 * file's SHA-256, so the models used are exactly the published ones.
 *
 *   node scripts/fetch-models.js               download from the sources below
 *   node scripts/fetch-models.js --from <dir>  copy files you already have
 *                                               (named det.onnx, rec.onnx, keys.txt)
 *
 * The ONNX files are the PaddleOCR models converted to ONNX and published by
 * the RapidOCR project; keys.txt is PaddleOCR's character list. Apache-2.0.
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIR = path.join(ROOT, 'models')

const FILES = [
    {
        name: 'det.onnx', bytes: 4745517,
        sha256: 'd2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9',
        url: 'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx',
    },
    {
        name: 'rec.onnx', bytes: 10857958,
        sha256: '48fc40f24f6d2a207a2b1091d3437eb3cc3eb6b676dc3ef9c37384005483683b',
        url: 'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_rec_infer.onnx',
    },
    {
        name: 'keys.txt', bytes: 26249,
        sha256: '28b2362ad4ab2dc38769aa72feb535e3a9ddb3fd2a7585a05920e6393b1dc7f7',
        url: 'https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/release/2.7/ppocr/utils/ppocr_keys_v1.txt',
    },
]

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex')
const at = process.argv.indexOf('--from')
const from = at === -1 ? null : process.argv[at + 1]

fs.mkdirSync(DIR, { recursive: true })
for(const file of FILES){
    const target = path.join(DIR, file.name)
    if(fs.existsSync(target) && sha256(fs.readFileSync(target)) === file.sha256){
        console.log(`ok       ${file.name} (already there)`)
        continue
    }
    let data
    if(from){
        data = fs.readFileSync(path.join(from, file.name))
    } else {
        console.log(`download ${file.url}`)
        const response = await fetch(file.url)
        if(!response.ok) throw new Error(`${file.url}: HTTP ${response.status}`)
        data = Buffer.from(await response.arrayBuffer())
    }
    const hash = sha256(data)
    if(hash !== file.sha256){
        throw new Error(`${file.name}: SHA-256 is ${hash}, expected ${file.sha256} - not the published file, not saved`)
    }
    fs.writeFileSync(target, data)
    console.log(`ok       ${file.name} (${data.length} bytes, SHA-256 checked)`)
}
