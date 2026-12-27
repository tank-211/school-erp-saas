/**
 * utils/sheetFile.js — reads an uploaded .xlsx / .xls / .csv into row objects,
 * and writes workbooks (the import template). Uses SheetJS (the same library
 * the Lead backend uses for its bulk upload).
 */
import XLSX from 'xlsx';

/** Rows of the "Students" sheet (or the first sheet) as { header: value }. */
export const readSheetRows = (buffer) => {
  // cellDates: date cells come back as dates, not as text in the file's own format
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: true });
  const name = workbook.SheetNames.find((n) => /student/i.test(n)) || workbook.SheetNames[0];
  const sheet = name ? workbook.Sheets[name] : null;
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: true });
  const formatted = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  // Keep displayed identifiers as text, including custom leading-zero formats.
  return rows.map((row,i)=>{
    for(const key of Object.keys(row)){
      const header=key.toLowerCase().replace(/\(.*?\)/g,'').replace(/[^a-z0-9]/g,'');
      if(['generalregisterno','generalregisternumber','grno','grnumber','gr','admissionno','admissionnumber','admno'].includes(header))row[key]=formatted[i]?.[key]??row[key];
    }
    return row;
  });
};

/** { sheetName: [[cell, ...], ...] } -> .xlsx file contents. */
export const writeWorkbook = (sheets) => {
  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    if(name==='Students'){for(const cell of ['A2','B2'])if(sheet[cell])sheet[cell].z='@';}
    const widths = (rows[0] || []).map((_, i) =>
      Math.min(60, Math.max(10, ...rows.map((r) => String(r[i] ?? '').length + 2)))
    );
    sheet['!cols'] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
};

