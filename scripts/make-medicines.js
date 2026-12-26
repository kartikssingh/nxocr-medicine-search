/**
 * Writes data/medicines.json: about 500 MADE-UP medicines.
 *
 * Generic (molecule) names are standard drug names; the brand names are invented
 * from random syllables and the makers are fictional. Seeded, so every run
 * writes the same file.
 *
 *   node scripts/make-medicines.js
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

// Small seeded random generator (mulberry32).
const rng = (seed) => () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const random = rng(20261227)
const pick = (list) => list[Math.floor(random() * list.length)]

// [generic, strengths, forms]
const MOLECULES = [
    ['Paracetamol', ['500 mg', '650 mg'], ['Tablet', 'Suspension']],
    ['Ibuprofen', ['200 mg', '400 mg'], ['Tablet']],
    ['Diclofenac', ['50 mg', '100 mg'], ['Tablet', 'Gel']],
    ['Aceclofenac', ['100 mg'], ['Tablet']],
    ['Amoxicillin', ['250 mg', '500 mg'], ['Capsule', 'Syrup']],
    ['Azithromycin', ['250 mg', '500 mg'], ['Tablet', 'Syrup']],
    ['Cefixime', ['200 mg'], ['Tablet', 'Syrup']],
    ['Ciprofloxacin', ['250 mg', '500 mg'], ['Tablet']],
    ['Doxycycline', ['100 mg'], ['Capsule']],
    ['Metronidazole', ['200 mg', '400 mg'], ['Tablet']],
    ['Cetirizine', ['5 mg', '10 mg'], ['Tablet', 'Syrup']],
    ['Levocetirizine', ['5 mg'], ['Tablet']],
    ['Fexofenadine', ['120 mg', '180 mg'], ['Tablet']],
    ['Montelukast', ['4 mg', '10 mg'], ['Tablet']],
    ['Pantoprazole', ['20 mg', '40 mg'], ['Tablet']],
    ['Omeprazole', ['20 mg'], ['Capsule']],
    ['Rabeprazole', ['20 mg'], ['Tablet']],
    ['Ranitidine', ['150 mg'], ['Tablet']],
    ['Domperidone', ['10 mg'], ['Tablet', 'Suspension']],
    ['Ondansetron', ['4 mg', '8 mg'], ['Tablet']],
    ['Metformin', ['500 mg', '1000 mg'], ['Tablet']],
    ['Glimepiride', ['1 mg', '2 mg'], ['Tablet']],
    ['Sitagliptin', ['50 mg', '100 mg'], ['Tablet']],
    ['Amlodipine', ['5 mg', '10 mg'], ['Tablet']],
    ['Telmisartan', ['40 mg', '80 mg'], ['Tablet']],
    ['Losartan', ['25 mg', '50 mg'], ['Tablet']],
    ['Atenolol', ['25 mg', '50 mg'], ['Tablet']],
    ['Metoprolol', ['25 mg', '50 mg'], ['Tablet']],
    ['Atorvastatin', ['10 mg', '20 mg'], ['Tablet']],
    ['Rosuvastatin', ['10 mg', '20 mg'], ['Tablet']],
    ['Clopidogrel', ['75 mg'], ['Tablet']],
    ['Aspirin', ['75 mg', '150 mg'], ['Tablet']],
    ['Levothyroxine', ['25 mcg', '50 mcg', '100 mcg'], ['Tablet']],
    ['Prednisolone', ['5 mg', '10 mg'], ['Tablet']],
    ['Salbutamol', ['2 mg', '100 mcg'], ['Tablet', 'Inhaler']],
    ['Vitamin D3', ['60000 IU'], ['Capsule']],
    ['Calcium Carbonate', ['500 mg'], ['Tablet']],
    ['Ferrous Ascorbate', ['100 mg'], ['Tablet']],
    ['Folic Acid', ['5 mg'], ['Tablet']],
    ['Methylcobalamin', ['500 mcg', '1500 mcg'], ['Tablet']],
    ['Multivitamin', [''], ['Capsule', 'Syrup']],
    ['Oral Rehydration Salts', ['21 g'], ['Sachet']],
    ['Clotrimazole', ['1%'], ['Cream']],
    ['Mupirocin', ['2%'], ['Ointment']],
    ['Betamethasone', ['0.1%'], ['Cream']],
    ['Fluconazole', ['150 mg'], ['Tablet']],
    ['Albendazole', ['400 mg'], ['Tablet', 'Suspension']],
    ['Ivermectin', ['12 mg'], ['Tablet']],
    ['Dextromethorphan', ['10 mg/5 ml'], ['Syrup']],
    ['Ambroxol', ['30 mg'], ['Tablet', 'Syrup']],
    ['Loperamide', ['2 mg'], ['Capsule']],
    ['Sertraline', ['50 mg'], ['Tablet']],
    ['Escitalopram', ['10 mg'], ['Tablet']],
    ['Gabapentin', ['300 mg'], ['Capsule']],
    ['Tramadol', ['50 mg'], ['Capsule']],
]

const START = ['Ka', 'Lo', 'Mi', 'Ze', 'Tri', 'Va', 'No', 'Pe', 'Ru', 'Si', 'Do', 'Fa', 'Gu', 'Hel', 'Jo', 'Qui', 'Bo', 'Cy', 'Ex', 'Ul']
const MIDDLE = ['ra', 'lo', 'mi', 'ven', 'tor', 'pha', 'xi', 'del', 'no', 'qua', 'ri', 'sa', 'bel', 'cor', 'du']
const END = ['zen', 'vix', 'ova', 'trel', 'max', 'dol', 'pin', 'quil', 'rex', 'tan', 'mid', 'zole', 'nex', 'cet', 'lar']
const MAKERS = ['Demo Pharma', 'Sample Labs', 'Example Healthcare', 'Placeholder Remedies', 'Fictional Biotech', 'Mock Lifesciences']
const PACKS = { Tablet: ['1x10', '1x15', '1x30'], Capsule: ['1x10', '1x15'], Syrup: ['60 ml', '100 ml'], Suspension: ['60 ml'], Gel: ['30 g'], Cream: ['15 g', '30 g'], Ointment: ['5 g'], Inhaler: ['200 doses'], Sachet: ['1x1'] }

const brandName = (used) => {
    for(;;){
        const name = pick(START) + (random() < 0.6 ? pick(MIDDLE) : '') + pick(END)
        if(!used.has(name)){ used.add(name); return name }
    }
}

const items = []
const used = new Set()
let id = 1
// Each molecule gets several invented brands, so "similar medicines" has
// something real to find: other brands of the same molecule.
while(items.length < 500){
    const [generic, strengths, forms] = MOLECULES[(id - 1) % MOLECULES.length]
    const brand = brandName(used)
    const form = pick(forms)
    const strength = pick(strengths)
    items.push({
        id: `M${String(id).padStart(4, '0')}`,
        name: [brand, strength, form].filter(Boolean).join(' '),
        generic,
        form,
        strength,
        maker: pick(MAKERS),
        pack: pick(PACKS[form]),
    })
    id++
}

const out = path.join(ROOT, 'data', 'medicines.json')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, JSON.stringify(items, null, 1) + '\n')
console.log(`wrote ${items.length} made-up medicines to data/medicines.json`)
