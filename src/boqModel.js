export function validateBoqRows(rows) {
  const errors = []
  if (!Array.isArray(rows) || rows.length === 0) {
    return ['يجب أن يحتوي الاستيراد على بند BOQ واحد على الأقل.']
  }

  const codes = new Set()
  rows.forEach((row, index) => {
    const line = index + 1
    const code = String(row?.itemCode || '').trim()
    const description = String(row?.description || '').trim()
    const unit = String(row?.unit || '').trim()
    const contractQuantity = Number(row?.contractQuantity)
    const unitPrice = Number(row?.unitPrice)
    if (!code || code.length > 100) errors.push(`رمز بند BOQ مفقود أو طويل في الصف ${line}.`)
    const normalizedCode = code.toLocaleLowerCase()
    if (normalizedCode && codes.has(normalizedCode)) errors.push(`رمز بند BOQ مكرر في الصف ${line}: ${code}.`)
    if (normalizedCode) codes.add(normalizedCode)
    if (!description || description.length > 2000) errors.push(`وصف بند BOQ مفقود أو طويل في الصف ${line}.`)
    if (!unit || unit.length > 40) errors.push(`وحدة بند BOQ مفقودة أو طويلة في الصف ${line}.`)
    if (!Number.isFinite(contractQuantity) || contractQuantity <= 0) errors.push(`كمية العقد يجب أن تكون أكبر من صفر في الصف ${line}.`)
    if (!Number.isFinite(unitPrice) || unitPrice < 0) errors.push(`سعر الوحدة يجب ألا يكون سالبًا في الصف ${line}.`)
  })
  return errors
}

export function summarizeBoqProgress(items, approvedLines) {
  const quantities = new Map()
  for (const line of Array.isArray(approvedLines) ? approvedLines : []) {
    const quantity = Number(line?.quantity)
    if (!line?.boq_item_id || !Number.isFinite(quantity) || quantity <= 0) continue
    quantities.set(line.boq_item_id, (quantities.get(line.boq_item_id) || 0) + quantity)
  }
  return (Array.isArray(items) ? items : []).map(item => {
    const approvedQuantity = quantities.get(item.id) || 0
    const contractQuantity = Number(item.contract_quantity)
    return {
      ...item,
      approvedQuantity,
      completionPercent: Number.isFinite(contractQuantity) && contractQuantity > 0
        ? Math.min(100, approvedQuantity / contractQuantity * 100)
        : 0
    }
  })
}
