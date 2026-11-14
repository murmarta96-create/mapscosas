import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentMenu } from '../src/segmentar-cartas.mjs';

const text = 'Entrantes\nCroquetas 8 €\n\nPostres\nFlan 5 €';
const config = { apiKey: 'prueba', model: 'gpt-5-mini' };

function structuredResponse(secciones) {
  return Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ secciones }) }] }],
  });
}

test('reconstruye secciones del OCR y conserva solo palabras clave presentes', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const request = JSON.parse(options.body);
    assert.equal(request.store, false);
    assert.ok(request.text.format.strict);
    assert.match(request.input, /2: Croquetas 8 €/u);
    return structuredResponse([
      { hasta_linea: 3, titulo: 'Entrantes', palabras_clave: ['Croquetas', 'Cocido', 'Croquetas'] },
      { hasta_linea: 5, titulo: 'Título inventado', palabras_clave: ['Flan'] },
    ]);
  });
  const sections = await segmentMenu(text, config);
  assert.equal(sections.map(section => section.texto).join('\n'), text);
  assert.deepEqual(sections[0].palabras_clave, ['Croquetas']);
  assert.equal(sections[0].titulo, 'Entrantes');
  assert.equal(sections[1].titulo, null);
  assert.equal(sections[1].desde_linea, 4);
});

test('rechaza rangos que omiten líneas del OCR', async t => {
  t.mock.method(globalThis, 'fetch', async () =>
    structuredResponse([{ hasta_linea: 2, titulo: 'Entrantes', palabras_clave: [] }]));
  await assert.rejects(segmentMenu(text, config), /líneas sin cubrir/u);
});
