import ExcelJS from 'exceljs';

// exceljs 4.4.0 types its buffers as a local `interface Buffer extends ArrayBuffer`, which is not Node's Buffer.
type ExcelBuffer = Parameters<ExcelJS.Xlsx['load']>[0];

export async function loadWorkbook(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ExcelBuffer);
  return wb;
}

export async function saveWorkbook(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer());
}
