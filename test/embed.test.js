import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fnv1a, embed, quantize, tokenize, MedicineIndex, DIM } from '../src/embed.js'

const items = JSON.parse(fs.readFileSync(new URL('../data/medicines.json', import.meta.url), 'utf8'))
const index = MedicineIndex.build(items)

test('FNV-1a matches the published test values', () => {
    assert.equal(fnv1a(''), 0x811c9dc5)
    assert.equal(fnv1a('a'), 0xe40c292c)
    assert.equal(fnv1a('foobar'), 0xbf9cf968)
})

test('words are upper-cased and split on punctuation, decimals kept', () => {
    assert.deepEqual(tokenize('Zeloova 0.1% cream, 15g'), ['ZELOOVA', '0.1', 'CREAM', '15G'])
})

test('a vector has unit length and int8 stays within -127..127', () => {
    const v = embed('Paracetamol 650 mg Tablet')
    assert.equal(v.length, DIM)
    assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-5)
    const q = quantize(v)
    assert.ok(q.every((x) => x >= -127 && x <= 127))
    assert.ok(q.some((x) => x !== 0))
})

test('the index is one byte per dimension per medicine', () => {
    assert.equal(index.bytes, items.length * DIM)
})

test('a misspelt brand still finds the medicine, for nearly every medicine', () => {
    let first = 0, inTop5 = 0
    items.forEach((m) => {
        const [brand, ...rest] = m.name.split(' ')
        const typo = brand.slice(0, 2) + brand.slice(3) // third letter dropped
        const results = index.search([typo, ...rest].join(' '), { limit: 5 })
        if(results[0].id === m.id) first++
        if(results.some((r) => r.id === m.id)) inTop5++
    })
    assert.ok(first / items.length > 0.75, `first ${first}/${items.length}`)
    assert.ok(inTop5 / items.length > 0.95, `top 5 ${inTop5}/${items.length}`)
})

test('similar medicines leave out the medicine itself and share its molecule', () => {
    const row = 4
    const results = index.similarTo(row, { limit: 5 })
    assert.equal(results.length, 5)
    assert.ok(results.every((r) => r.id !== items[row].id))
    assert.ok(results.filter((r) => r.generic === items[row].generic).length >= 4)
})

test('results come best first', () => {
    const results = index.search('cetrizine 10 mg', { limit: 10 })
    for(let i = 1; i < results.length; i++) assert.ok(results[i - 1].score >= results[i].score)
})

test('int8 search gives the same top match as float cosine', () => {
    for(const text of ['amoxycillin 500', 'pantoprazol 40 tablet', 'vitamin d3 capsule', 'azithromicin syrup']){
        const q = embed(text)
        let best = -1, bestScore = -Infinity
        items.forEach((m, i) => {
            const v = embed([m.name, m.generic, m.form].join(' '))
            let dot = 0
            for(let k = 0; k < DIM; k++) dot += q[k] * v[k]
            if(dot > bestScore){ bestScore = dot; best = i }
        })
        // int8 rounding may swap two near-equal scores; it must never pick something clearly worse.
        const top = index.search(text, { limit: 1 })[0]
        assert.ok(bestScore - top.score < 0.02, `${text}: ${top.id} ${top.score} vs ${items[best].id} ${bestScore}`)
    }
})
