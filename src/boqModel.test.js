import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeBoqProgress, validateBoqRows} from './boqModel.js'

const validRow = {
  itemCode: 'C-01',
  description: 'Concrete works',
  unit: 'm3',
  contractQuantity: 100,
  unitPrice: 25.5
}

test('validates required BOQ fields and detects duplicate codes case-insensitively', () => {
  assert.deepEqual(validateBoqRows([validRow]), [])
  const errors = validateBoqRows([
    validRow,
    {...validRow, itemCode: 'c-01', contractQuantity: -1, unitPrice: -2}
  ])
  assert.ok(errors.some(error => error.includes('مكرر')))
  assert.ok(errors.some(error => error.includes('كمية العقد')))
  assert.ok(errors.some(error => error.includes('سعر الوحدة')))
})

test('counts approved quantities only and caps completion at 100 percent', () => {
  const result = summarizeBoqProgress(
    [{id: 'item-1', contract_quantity: 10}],
    [
      {boq_item_id: 'item-1', quantity: 6},
      {boq_item_id: 'item-1', quantity: 8},
      {boq_item_id: 'other', quantity: 500},
      {boq_item_id: 'item-1', quantity: -1}
    ]
  )
  assert.equal(result[0].approvedQuantity, 14)
  assert.equal(result[0].completionPercent, 100)
})
