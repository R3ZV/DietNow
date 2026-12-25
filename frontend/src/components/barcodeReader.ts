/** Reads the product barcode in a video frame; null when there is none. */
export type BarcodeReader = (video: HTMLVideoElement) => Promise<string | null>;

type Format = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e';
interface Detector { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
interface NativeDetector {
  new (options: { formats: Format[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

/** The formats printed on packaged food. */
const FORMATS: Format[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

/**
 * Uses the browser's BarcodeDetector where it reads product barcodes (Chrome on Android) and
 * otherwise a WebAssembly decoder with the same API, downloaded only when it is needed.
 */
export async function createBarcodeReader(): Promise<BarcodeReader> {
  const detector = await nativeDetector() ?? await bundledDetector();
  return async (video) => (await detector.detect(video))[0]?.rawValue ?? null;
}

async function nativeDetector(): Promise<Detector | null> {
  const Native = (globalThis as { BarcodeDetector?: NativeDetector }).BarcodeDetector;
  if (!Native) return null;
  try {
    const supported = await Native.getSupportedFormats();
    return FORMATS.every((format) => supported.includes(format)) ? new Native({ formats: FORMATS }) : null;
  } catch {
    return null;
  }
}

async function bundledDetector(): Promise<Detector> {
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  // The library's default is a public CDN; serve the decoder from our own origin instead.
  await prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
    fireImmediately: true,
  });
  return new BarcodeDetector({ formats: FORMATS });
}
