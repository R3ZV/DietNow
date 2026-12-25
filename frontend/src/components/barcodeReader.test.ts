import { vi } from 'vitest';
import { createBarcodeReader } from './barcodeReader';

const ponyfill = vi.hoisted(() => ({ detect: vi.fn(), prepare: vi.fn(async () => {}) }));
vi.mock('barcode-detector/ponyfill', () => ({
  BarcodeDetector: class { detect = ponyfill.detect; },
  prepareZXingModule: ponyfill.prepare,
}));

function nativeDetector(formats: string[], detect = vi.fn()) {
  vi.stubGlobal('BarcodeDetector', class {
    static getSupportedFormats = async () => formats;
    detect = detect;
  });
  return detect;
}
const video = {} as HTMLVideoElement;

it('uses the browser detector when it reads product barcodes', async () => {
  nativeDetector(['ean_13', 'ean_8', 'upc_a', 'upc_e']).mockResolvedValue([{ rawValue: '123' }]);
  const read = await createBarcodeReader();
  expect(await read(video)).toBe('123');
  expect(ponyfill.prepare).not.toHaveBeenCalled();
});

it('falls back to the bundled library, served from our own origin', async () => {
  nativeDetector(['qr_code']);
  ponyfill.detect.mockResolvedValue([{ rawValue: '456' }]);
  const read = await createBarcodeReader();
  expect(await read(video)).toBe('456');
  const [{ overrides }] = ponyfill.prepare.mock.calls[0] as unknown as [{ overrides: { locateFile: (p: string, d: string) => string } }];
  expect(overrides.locateFile('zxing_reader.wasm', 'https://cdn.example/')).not.toContain('cdn.example');
});

it('reports nothing for an empty frame', async () => {
  nativeDetector(['ean_13', 'ean_8', 'upc_a', 'upc_e']).mockResolvedValue([]);
  expect(await (await createBarcodeReader())(video)).toBeNull();
});
