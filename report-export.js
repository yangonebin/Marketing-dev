import { zipSync, strToU8 } from './node_modules/fflate/esm/browser.js';

const sheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const types = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const xml = str => String(str).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

function address(col, row) {
  let letters = '';
  for (let i = col + 1; i; i = Math.floor((i-1)/26)) letters = String.fromCharCode(65+(i-1)%26) + letters;
  return letters + (row+1);
}

// Daily Check palette. Each data band has text, integer, percent and decimal formats.
const styles = { body: 1, total: 5, attribute: 9, media: 10, purchase: 11, ga: 12, title: 13 };
function dailyStyles() {
  const fonts = [[10,false,'000000'],[10,true,'000000'],[10,true,'FFFFFF'],[26,true,'000000']]
    .map(([size,bold,color]) => '<font>'+(bold ? '<b/>' : '')+'<sz val="'+size+'"/><color rgb="FF'+color+'"/><name val="맑은 고딕"/><charset val="129"/></font>');
  const fills = ['FFFF99','000000','002060','0070C0','C00000'].map(color =>
    '<fill><patternFill patternType="solid"><fgColor rgb="FF'+color+'"/><bgColor indexed="64"/></patternFill></fill>');
  const border = ['left','right','top','bottom'].map(side =>
    '<'+side+' style="thin"><color rgb="FF808080"/></'+side+'>').join('');
  const formats = [0,3,10,4];
  const records = [0,1].flatMap(font=>formats.map(fmt=>[font,font ? 2 : 0,fmt]));
  records.push([2,3,0],[2,4,0],[2,5,0],[2,6,0],[3,0,0]);
  // Excel applies index zero to cells outside the exported range as well.
  records.unshift([0,0,0]);
  const xfs = records.map(([font,fill,fmt],i) => {
    if (i === 0) return '<xf xfId="0" fontId="0" fillId="0" borderId="0" numFmtId="0"/>';
    const title = i === styles.title;
    const wrap = !title && !fmt && i < styles.attribute;
    return '<xf xfId="0" fontId="'+font+'" fillId="'+fill+'" borderId="'+(title ? 0 : 1)+'" numFmtId="'+fmt
      + '" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1" applyBorder="1">'
      + '<alignment vertical="center" horizontal="'+(title ? 'left' : 'center')+'" wrapText="'+Number(wrap)+'" shrinkToFit="'+Number(!wrap && !title)+'"/></xf>';
  });
  return '<styleSheet xmlns="'+sheetNS+'"><fonts count="4">'+fonts.join('')+'</fonts>'
    + '<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+fills.join('')+'</fills>'
    + '<borders count="2"><border/><border>'+border+'</border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="'+xfs.length+'">'+xfs.join('')+'</cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

function headerStyle(label, fallback) {
  if (/GA|애널리틱스/i.test(label)) return styles.ga;
  if (/구매|전환 데이터/.test(label)) return styles.purchase;
  if (/매체 데이터|광고 데이터/.test(label)) return styles.media;
  if (/속성|선택 기간|^소재$/.test(label)) return styles.attribute;
  return fallback;
}

function cellXml(value, ref, base) {
  const number = value.replaceAll(',', '').replace('−','-');
  if (base < styles.attribute && /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?%?$/.test(number)) {
    const percent = number.endsWith('%');
    const n = percent ? parseFloat(number)/100 : Number(number);
    const style = base + (percent ? 2 : Number.isInteger(n) ? 1 : 3);
    return '<c r="'+ref+'" s="'+style+'"><v>'+n+'</v></c>';
  }
  return '<c r="'+ref+'" s="'+base+'" t="inlineStr"><is><t>'+xml(value.slice(0,32767))+'</t></is></c>';
}

function drawing(images) {
  const anchors = images.map(({row, image}, i) => {
    const scale = Math.min(112 / image.width, 112 / image.height);
    const width = Math.round(image.width * scale), height = Math.round(image.height * scale);
    const size = 'cx="'+width*9525+'" cy="'+height*9525+'"';
    return '<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>'+Math.round((140-width)*4762.5)
      + '</xdr:colOff><xdr:row>'+row+'</xdr:row><xdr:rowOff>'+Math.round((128-height)*4762.5)+'</xdr:rowOff></xdr:from>'
      + '<xdr:ext '+size+'/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="'+(i+1)+'" name="Creative '+(i+1)+'"/>'
      + '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
      + '<xdr:blipFill><a:blip r:embed="rId'+(i+1)+'"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
      + '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext '+size+'/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>'
      + '</xdr:pic><xdr:clientData/></xdr:oneCellAnchor>';
  });
  return '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+relNS+'">'+anchors.join('')+'</xdr:wsDr>';
}

function worksheet(rows, links=[]) {
  const hasImages = rows.some(row => row.image);
  const hyperlinks = links.map((link,i) => '<hyperlink ref="A'+(rows.length-links.length+i+1)+'" r:id="rId'+(i+1)+'"/>');
  const occupied = new Set(), widths = [], merges = [];
  let frozen = 0;
  const bands = [], metrics = [];
  const empty = /^(?:[-–—]|N\/A)?$/i;
  const body = rows.map((row, y) => {
    if (row.header && frozen === y) frozen++;
    let x = 0;
    const dataRow = !row.header && (row.image || row.cells.some(c => !empty.test(c.value.trim())));
    const cells = row.cells.map(({value, span=1, height=1}) => {
      while (occupied.has(address(x,y))) x++;
      const ref = address(x,y);
      if (row.header && !row.title && span === 1) {
        const label = value.replace(/\s+/g,'');
        const rate = /CTR|VTR|CVR|ROAS|률|비율|비중|%/i.test(label);
        metrics[x] = rate ? '0%' : /광고비|소진|예산|노출|클릭|조회|구매|매출|전환|세션수|사용자수|장바구니|도달|주문|CPO|CPA|CPM|CPC|CPV|AOV|SCROLL/i.test(label) ? '0' : null;
      }
      if (dataRow && span === 1 && metrics[x] && empty.test(value.trim())) value = metrics[x];
      if (!value.trim() && !row.image) { x += span; return ''; }
      if (span > 1 || height > 1) {
        merges.push('<mergeCell ref="'+ref+':'+address(x+span-1,y+height-1)+'"/>');
        for (let j=1; j<height; j++) for (let i=0; i<span; i++) occupied.add(address(x+i,y+j));
      }
      const length = value.replace(/[^\x00-\x7f]/g,'aa').length;
      widths[x] = Math.max(widths[x] || 15, Math.min(60, Math.ceil(length/span)+6));
      let style = row.total ? styles.total : styles.body;
      if (row.title) style = styles.title;
      else if (row.header) {
        style = bands[x] ?? headerStyle(value, row.ga ? styles.ga : styles.media);
        if (span > 1) for (let i=x; i<x+span; i++) bands[i] = style;
      }
      x += span;
      return cellXml(value,ref,style);
    });
    return '<row r="'+(y+1)+'" ht="'+(row.image ? 96 : row.title ? 38 : row.header ? 28 : row.cells.some(c=>c.value.length>28) ? 34 : 21)+'" customHeight="1">'+cells.join('')+'</row>';
  });
  if (hasImages) widths[0] = 21;
  const cols = widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>');
  const pane = frozen ? '<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="'+frozen+'" topLeftCell="A'+(frozen+1)+'" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
  return '<worksheet xmlns:r="'+relNS+'" xmlns="'+sheetNS+'">'+pane+'<cols>'+cols.join('')+'</cols><sheetData>'+body.join('')+'</sheetData>'
    + (merges.length ? '<mergeCells count="'+merges.length+'">'+merges.join('')+'</mergeCells>' : '')
    + (links.length ? '<hyperlinks>'+hyperlinks.join('')+'</hyperlinks>' : '')
    + (hasImages ? '<drawing r:id="rId'+(links.length+1)+'"/>' : '') + '</worksheet>';
}

export function makeWorkbook(tables) {
  const files = {};
  const put = (path,body) => { files[path] = strToU8('<?xml version="1.0" encoding="UTF-8"?>'+body); };
  const relationships = items => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + items.map(([type,target],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+relNS+'/'+type+'" Target="'+xml(target)+'"'+(type==='hyperlink' ? ' TargetMode="External"' : '')+'/>').join('')+'</Relationships>';
  put('_rels/.rels', relationships([['officeDocument','xl/workbook.xml']]));
  const parts = tables.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml');
  put('xl/_rels/workbook.xml.rels', relationships([...parts.map(path=>['worksheet',path]),['styles','styles.xml']]));
  const drawings = [];
  tables.forEach(({rows, links=[]}, i) => {
    const images = rows.flatMap((item,row) => item.image ? [{row,image:item.image}] : []);
    const refs = links.map(({url}) => ['hyperlink',url]);
    if (images.length) {
      const file = 'drawing'+(i+1)+'.xml';
      refs.push(['drawing','../drawings/'+file]);
      drawings.push('<Override PartName="/xl/drawings/'+file+'" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>');
      put('xl/drawings/'+file, drawing(images));
      const media = images.map(({image},j) => {
        const name = 'preview'+(i+1)+'_'+(j+1)+'.'+image.ext;
        files['xl/media/'+name] = image.bytes;
        return ['image','../media/'+name];
      });
      put('xl/drawings/_rels/'+file+'.rels',relationships(media));
    }
    if (refs.length) put('xl/worksheets/_rels/sheet'+(i+1)+'.xml.rels',relationships(refs));
  });
  put('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>'+drawings.join('')+'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + [['workbook.xml','sheet.main'],['styles.xml','styles'],...parts.map(path=>[path,'worksheet'])].map(([path,type])=>'<Override PartName="/xl/'+path+'" ContentType="'+types+'.'+type+'+xml"/>').join('')+'</Types>');
  put('xl/styles.xml',dailyStyles());
  const sheets = tables.map(({name,rows},i)=>{
    put('xl/'+parts[i],worksheet(rows,tables[i].links));
    const title = (i+1)+' '+name.replace(/[\\/:?*\[\]']/g,' ').trim().slice(0,26);
    return '<sheet name="'+xml(title)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>';
  });
  put('xl/workbook.xml','<workbook xmlns="'+sheetNS+'" xmlns:r="'+relNS+'"><sheets>'+sheets.join('')+'</sheets></workbook>');
  return zipSync(files,{level: 4});
}

function visible(element) {
  return element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
}

function readTable(table) {
  const name = table.getAttribute('aria-label')
    || document.getElementById(table.getAttribute('aria-labelledby'))?.innerText
    || table.closest('article,section')?.querySelector('h2,h3')?.innerText || '실적';
  const rows = [...table.rows].filter(visible).map(row => ({
    src: row.querySelector('.sales-creative-image img')?.src,
    total: row.matches('.media-total-row,.breakdown-sum,.media-weekly-total') ||
      [...row.cells].slice(0,3).some(cell => /^(합계|총계|소계|total)$/i.test(cell.innerText.trim())),
    ga: table.matches('.ga-daily-table,.weekly-ga-table'),
    header: row.parentElement === table.tHead,
    cells: [...row.cells].filter(visible).map(cell => {
      const main = cell.querySelector('.media-value-with-gap strong, .ga-cell strong');
      const value = (main || cell).innerText.trim().replace(/\s+/g,' ');
      return { value, span: cell.colSpan, height: cell.rowSpan };
    }),
  })).filter(row => row.cells.length);
  const links = table.matches('.sales-creative-table')
    ? [...document.querySelectorAll('#campaign-creative-source a')].filter(visible)
      .map(a=>({url:a.href, label:a.textContent})) : [];
  for (const link of links) rows.push({cells:[{value:link.label+' ↗',span:4}]});
  const columns = Math.max(1, ...rows.map(row => row.cells.reduce((sum,c)=>sum+(c.span || 1),0)));
  rows.unshift({title:true,header:true,cells:[{value:name,span:columns}]});
  return {name,rows,links};
}

async function embedImages(tables) {
  const queue = tables.flatMap(table => table.rows).filter(row => row.src);
  let failed = 0;
  async function worker() {
    while (queue.length) {
      const row = queue.pop();
      try {
        const res = await fetch(row.src, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw Error('Image unavailable');
        const blob = await res.blob();
        const bitmap = await createImageBitmap(blob);
        const { width, height } = bitmap;
        bitmap.close();
        row.image = {width, height, ext: blob.type === 'image/png' ? 'png' : 'jpg', bytes: new Uint8Array(await blob.arrayBuffer())};
        row.cells[0].value = '';
      } catch {
        row.cells[0].value = '이미지 로드 실패';
        failed++;
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(4,queue.length)}, worker));
  return failed;
}

export async function downloadTables(selected) {
  const tables = (selected ? [selected] : [...document.querySelectorAll('main table')]).filter(visible)
    .filter(table => table.querySelector('tbody tr') && !table.querySelector('tbody .empty-state'))
    .map(readTable).filter(table => table.rows.some(row=>!row.header));
  if (!tables.length) return '내려받을 표가 없습니다. 조회가 끝난 후 다시 시도해 주세요.';
  const link = document.createElement('a');
  const title = document.querySelector('.sidebar nav a.active')?.innerText.replace(/\s+/g,' ') || '리포트';
  const filters = [...document.querySelectorAll('header select')].filter(visible).map(s=>s.selectedOptions[0]?.textContent);
  const range = document.querySelector('#period-dates');
  const dates = ['start-date','end-date'].map(id=>document.getElementById(id)?.value.replaceAll('-',''));
  const period = range && visible(range) ? (dates.every(Boolean) ? dates.join('-') : range.innerText) : '';
  const scope = selected ? (selected.matches('.sales-creative-table') ? '이미지포함' : tables[0].name) : '전체';
  link.download = [title.replace(/^\d+\s*/,''),scope,...filters,period].filter(Boolean).join('_').replace(/[\\/:?*"<>|]/g,'-').replace(/[. ]+$/, '')+'.xlsx';
  const failed = await embedImages(tables);
  link.href = URL.createObjectURL(new Blob([makeWorkbook(tables)], {type:types+'.sheet'}));
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  return '엑셀 다운로드를 시작했습니다. 표 '+tables.length+'개' + (failed ? ' · 이미지 로드 실패 '+failed+'건' : '');
}
