import test from 'node:test'
import assert from 'node:assert/strict'
import {strToU8,zipSync} from 'fflate'
import {parseBoqWorkbook,parseMasterDataWorkbook} from './boqImport.js'

function workbookFile(sheetXml){
 const files=zipSync({
  'xl/workbook.xml':strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="BOQ" r:id="rId1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
  'xl/sharedStrings.xml':strToU8('<sst><si><t>Item Code</t></si><si><t>Description</t></si><si><t>Unit</t></si><si><t>Contract Quantity</t></si><si><t>Unit Price</t></si><si><t>CON-01</t></si><si><t>Concrete</t></si><si><t>m3</t></si><si><t>Name</t></si><si><t>Crusher</t></si><si><t>ton</t></si></sst>'),
  'xl/worksheets/sheet1.xml':strToU8(sheetXml)
 })
 return {
  name:'boq.xlsx',
  size:files.length,
  arrayBuffer:async()=>files.buffer.slice(files.byteOffset,files.byteOffset+files.byteLength)
 }
}

const validSheet='<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row><row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2" t="s"><v>6</v></c><c r="C2" t="s"><v>7</v></c><c r="D2"><v>125.5</v></c><c r="E2"><v>8.25</v></c></row></sheetData></worksheet>'

test('reads validated BOQ records from the first Excel worksheet',async()=>{
 const rows=await parseBoqWorkbook(workbookFile(validSheet))
 assert.deepEqual(rows,[{
  itemCode:'CON-01',
  description:'Concrete',
  unit:'m3',
  contractQuantity:125.5,
  unitPrice:8.25
 }])
})

test('rejects formula-based values and invalid workbook files',async()=>{
 const formulaSheet=validSheet.replace('<c r="D2"><v>125.5</v></c>','<c r="D2"><f>SUM(A1:A2)</f><v>125.5</v></c>')
 await assert.rejects(parseBoqWorkbook(workbookFile(formulaSheet)),/احذف صيغ Excel/)
 await assert.rejects(parseBoqWorkbook({name:'boq.xls',size:10,arrayBuffer:async()=>new ArrayBuffer(10)}),/\.xlsx/)
})

test('parses searchable reference lists and rejects duplicate names',async()=>{
 const sheet='<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>8</v></c><c r="B1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>9</v></c><c r="B2" t="s"><v>10</v></c></row></sheetData></worksheet>'
 assert.deepEqual(await parseMasterDataWorkbook(workbookFile(sheet)),[{name:'Crusher',unit:'ton'}])
 const duplicateSheet=sheet.replace('</sheetData>','<row r="3"><c r="A3" t="s"><v>9</v></c><c r="B3" t="s"><v>10</v></c></row></sheetData>')
 await assert.rejects(parseMasterDataWorkbook(workbookFile(duplicateSheet)),/مكرر/)
})
