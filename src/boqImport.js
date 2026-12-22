import {XMLParser, XMLValidator} from 'fast-xml-parser'
import {unzipSync} from 'fflate'
import {validateBoqRows} from './boqModel.js'

const MAX_FILE_BYTES=10*1024*1024
const MAX_UNCOMPRESSED_BYTES=25*1024*1024
const MAX_ARCHIVE_ENTRIES=2000
const MAX_ROWS=5000

const parser=new XMLParser({
 ignoreAttributes:false,
 attributeNamePrefix:'@_',
 parseAttributeValue:false,
 parseTagValue:false,
 trimValues:false,
 processEntities:true
})

const boqColumns={
 itemCode:{required:true,aliases:['item code','item code no','code','رمز البند','كود البند','رقم البند']},
 description:{required:true,aliases:['description','work description','item description','الوصف','وصف البند']},
 unit:{required:true,aliases:['unit','uom','unit of measure','الوحدة','وحدة القياس']},
 contractQuantity:{required:true,aliases:['contract quantity','contract qty','quantity','qty','كمية العقد','الكمية التعاقدية']},
 unitPrice:{required:true,aliases:['unit price','price','سعر الوحدة']}
}
const masterDataColumns={
 name:{required:true,aliases:['name','item name','equipment','material','subcontractor','اسم','اسم الصنف','المعدة','المادة','المقاول']},
 unit:{required:false,aliases:['unit','uom','unit of measure','الوحدة','وحدة القياس']}
}

function list(value){return value===undefined?[]:Array.isArray(value)?value:[value]}
function text(value){
 if(value===undefined||value===null)return ''
 if(typeof value==='object')return ''
 return String(value).trim()
}
function normalizeHeader(value){
 return text(value).toLocaleLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ')
}
function numericValue(value){
 if(typeof value==='number')return value
 const normalized=text(value)
  .replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  .replace(/٬/g,'')
  .replace(/٫/g,'.')
 const commaDecimal=/^\d+,\d+$/.test(normalized)
 const number=Number(commaDecimal?normalized.replace(',','.'):normalized.replace(/,/g,''))
 return number
}
function cellColumn(reference){
 const letters=String(reference||'').match(/^[A-Z]+/i)?.[0]
 if(!letters)return -1
 return [...letters.toUpperCase()].reduce((index,letter)=>index*26+letter.charCodeAt(0)-64,0)-1
}
function xmlObject(bytes,name){
 if(!bytes)throw new Error(`ملف Excel غير مكتمل: ${name}`)
 const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 if(XMLValidator.validate(source)!==true)throw new Error(`تعذر قراءة بنية Excel: ${name}`)
 return parser.parse(source)
}
function resolveWorksheetTarget(target){
 const normalized=String(target||'').replace(/\\/g,'/')
 if(!normalized||normalized.split('/').includes('..'))throw new Error('مسار ورقة Excel غير صالح.')
 if(normalized.startsWith('/xl/'))return normalized.slice(1)
 if(normalized.startsWith('xl/'))return normalized
 if(normalized.startsWith('worksheets/'))return `xl/${normalized}`
 throw new Error('يجب أن تكون ورقة BOQ داخل ملف Excel نفسه.')
}
function workbookCellValue(cell,sharedStrings){
 if(cell?.f!==undefined)throw new Error('احذف صيغ Excel من ملف BOQ واستورد القيم المحسوبة فقط.')
 const value=text(cell?.v)
 if(cell?.['@_t']==='s'){
  const index=Number(value)
  if(!Number.isInteger(index)||index<0||index>=sharedStrings.length)throw new Error('مرجع نص Excel غير صالح.')
  return sharedStrings[index]
 }
 if(cell?.['@_t']==='inlineStr'){
  const inline=cell?.is?.t
  if(Array.isArray(cell?.is?.r))return cell.is.r.map(part=>text(part.t)).join('')
  return text(inline)
 }
 return value
}

async function parseXlsxTable(file,columnSpecs){
 if(!file||!String(file.name||'').toLocaleLowerCase().endsWith('.xlsx'))throw new Error('اختر ملف Excel بصيغة .xlsx.')
 if(!Number.isFinite(file.size)||file.size<=0||file.size>MAX_FILE_BYTES)throw new Error('يجب ألا يتجاوز ملف Excel 10 ميجابايت.')
 let files
 try{
  const bytes=new Uint8Array(await file.arrayBuffer())
  let archiveEntries=0
  let uncompressedBytes=0
  files=unzipSync(bytes,{filter:entry=>{
   archiveEntries++
   if(archiveEntries>MAX_ARCHIVE_ENTRIES)throw new Error('يحتوي ملف Excel على عدد كبير من الملفات.')
   uncompressedBytes+=entry.originalSize
   if(uncompressedBytes>MAX_UNCOMPRESSED_BYTES)throw new Error('الحجم الداخلي لملف Excel أكبر من الحد المسموح.')
   return entry.name.startsWith('xl/')&&(entry.name.endsWith('.xml')||entry.name.endsWith('.rels'))
  }})
 }catch(error){
  if(error instanceof Error&&/^(يحتوي|الحجم الداخلي)/.test(error.message))throw error
  throw new Error('تعذر فتح ملف Excel. تأكد أنه ملف .xlsx صالح وغير تالف.')
 }

 const workbook=xmlObject(files['xl/workbook.xml'],'workbook.xml')?.workbook
 const firstSheet=list(workbook?.sheets?.sheet)[0]
 if(!firstSheet)throw new Error('لا توجد ورقة عمل في ملف Excel.')
 const workbookRelationships=xmlObject(files['xl/_rels/workbook.xml.rels'],'workbook.xml.rels')?.Relationships
 const relationshipId=firstSheet['@_r:id']
 const relationship=list(workbookRelationships?.Relationship).find(item=>item['@_Id']===relationshipId)
 if(!relationship||relationship['@_TargetMode']==='External')throw new Error('تعذر تحديد ورقة BOQ داخل ملف Excel.')
 const sheetPath=resolveWorksheetTarget(relationship['@_Target'])
 const worksheet=xmlObject(files[sheetPath],sheetPath)?.worksheet
 if(!worksheet)throw new Error('ورقة BOQ غير صالحة.')

 const sharedStringDocument=files['xl/sharedStrings.xml']
 const sharedStrings=sharedStringDocument
  ? list(xmlObject(sharedStringDocument,'sharedStrings.xml')?.sst?.si).map(item=>
    list(item.t).map(text).join('')||list(item.r).map(part=>text(part.t)).join('')
   )
  : []
 const rows=list(worksheet.sheetData?.row)
 if(rows.length>MAX_ROWS+1)throw new Error(`يجب ألا يتجاوز الاستيراد ${MAX_ROWS} صفًا.`)
 const decodedRows=rows.map(row=>{
  const cells=new Map()
  for(const cell of list(row.c)){
   const column=cellColumn(cell['@_r'])
   if(column<0)throw new Error('يوجد مرجع خلية غير صالح في ورقة BOQ.')
   cells.set(column,workbookCellValue(cell,sharedStrings))
  }
  return cells
 })
 const headerIndex=decodedRows.findIndex(row=>[...row.values()].some(value=>text(value)))
 if(headerIndex<0)throw new Error('لا توجد عناوين أعمدة في ورقة BOQ.')
 const headers=decodedRows[headerIndex]
 const columns={}
 for(const [field,specification] of Object.entries(columnSpecs)){
  columns[field]=[...headers.entries()].find(([,value])=>specification.aliases.includes(normalizeHeader(value)))?.[0]
  if(columns[field]===undefined&&specification.required)throw new Error(`عمود مطلوب غير موجود في ملف Excel: ${specification.aliases[0]}.`)
 }
 const parsedRows=[]
 for(const [rowIndex,row] of decodedRows.entries()){
  if(rowIndex<=headerIndex||![...row.values()].some(value=>text(value)))continue
  parsedRows.push(Object.fromEntries(Object.entries(columns).map(([field,column])=>[
   field,
   column===undefined?undefined:row.get(column)
  ])))
 }
 if(parsedRows.length>MAX_ROWS)throw new Error(`يجب ألا يتجاوز الاستيراد ${MAX_ROWS} صفًا.`)
 return parsedRows
}

export async function parseBoqWorkbook(file){
 const parsed=await parseXlsxTable(file,boqColumns)
 const parsedRows=parsed.map(row=>({
  itemCode:text(row.itemCode),
  description:text(row.description),
  unit:text(row.unit),
  contractQuantity:numericValue(row.contractQuantity),
  unitPrice:numericValue(row.unitPrice)
 }))
 const errors=validateBoqRows(parsedRows)
 if(errors.length)throw new Error(errors.join(' '))
 return parsedRows
}

export async function parseMasterDataWorkbook(file){
 const parsed=await parseXlsxTable(file,masterDataColumns)
 const rows=parsed.map((row,index)=>({
  name:text(row.name),
  unit:text(row.unit)
 }))
 const errors=[]
 const names=new Set()
 rows.forEach((row,index)=>{
  const line=index+1
  const normalizedName=row.name.toLocaleLowerCase()
  if(!row.name||row.name.length>160)errors.push(`اسم العنصر مفقود أو طويل في الصف ${line}.`)
  if(normalizedName&&names.has(normalizedName))errors.push(`اسم عنصر مكرر في الصف ${line}: ${row.name}.`)
  if(normalizedName)names.add(normalizedName)
  if(row.unit.length>40)errors.push(`الوحدة طويلة في الصف ${line}.`)
 })
 if(!rows.length)errors.push('يجب أن يحتوي الاستيراد على عنصر واحد على الأقل.')
 if(errors.length)throw new Error(errors.join(' '))
 return rows
}
