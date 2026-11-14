import path from 'node:path';
import { rename, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

export const MENU_PDF = 'carta.pdf';

export async function writeMenuPdf(dir, photos, record, link, signal) {
  const target = path.join(dir, MENU_PDF);
  if (!photos.length) {
    await rm(target, { force: true });
    return null;
  }
  const [{ default: PDFDocument }, { default: sharp }] = await Promise.all([
    import('pdfkit'), import('sharp'),
  ]);
  const temporary = target + '.part';
  const pdf = new PDFDocument({ autoFirstPage: false, info: { Title: record.nombre || 'Carta' } });
  const writing = pipeline(pdf, createWriteStream(temporary), { signal });
  writing.catch(() => {});
  try {
    for (const photo of photos) {
      signal?.throwIfAborted();
      const image = await sharp(path.join(dir, path.basename(photo.archivo)))
        .rotate().flatten({ background: '#fff' }).jpeg({ quality: 92 }).toBuffer()
        .catch(cause => {
          throw Object.assign(new Error(`Foto ilegible: ${photo.archivo}`, { cause }), { photoId: photo.id });
        });
      signal?.throwIfAborted();
      pdf.addPage({ size: 'A4', margin: 28 });
      pdf.fontSize(13).text(record.nombre || record.id_caib);
      if (record.direccion) pdf.fontSize(10).text(record.direccion);
      if (link.url_ficha_google_maps) {
        pdf.fontSize(10).text('Ver ficha en Google Maps', { link: link.url_ficha_google_maps, underline: true });
      }
      const top = pdf.y + 12;
      pdf.image(image, 28, top, {
        fit: [pdf.page.width - 56, pdf.page.height - top - 28],
        align: 'center', valign: 'center',
      });
    }
    pdf.end();
    await writing;
    await rename(temporary, target);
    return MENU_PDF;
  } catch (error) {
    pdf.destroy();
    await writing.catch(() => {});
    await rm(temporary, { force: true });
    throw error;
  }
}
