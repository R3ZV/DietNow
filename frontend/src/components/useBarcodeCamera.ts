import { useEffect, useRef, useState } from 'react';
import { createBarcodeReader, type BarcodeReader } from './barcodeReader';

const SCAN_INTERVAL_MS = 150;
/** A barcode must be out of the picture this long before it is reported again. */
const SAME_CODE_PAUSE_MS = 1000;

function cameraError(err: unknown) {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError') return 'Camera access is blocked. Allow it in your browser settings, or type the number below.';
  if (name === 'NotFoundError') return 'No camera found on this device. Type the number below instead.';
  return 'The camera could not be started. Type the number below instead.';
}

/**
 * Shows the back camera in the returned video element and reports each barcode it reads while
 * `scanning`. The camera stays on between scans and is released on unmount.
 */
export function useBarcodeCamera(scanning: boolean, onRead: (code: string) => void) {
  const video = useRef<HTMLVideoElement>(null);
  const [reader, setReader] = useState<{ read: BarcodeReader } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const report = useRef(onRead);
  const lastRead = useRef({ code: '', seenAt: 0 });
  useEffect(() => { report.current = onRead; });

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        // Browsers hide the camera API on plain http pages.
        setError('This browser cannot use the camera here. Open the app over https, or type the number below.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) return stop();
        video.current!.srcObject = stream;
        await video.current!.play();
        const read = await createBarcodeReader();
        if (!cancelled) setReader({ read });
      } catch (err) {
        stop();
        if (!cancelled) setError(cameraError(err));
      }
    }
    void start();
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  useEffect(() => {
    if (!reader || !scanning) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    // "Scan again" usually starts with the previous product still in front of the camera.
    lastRead.current.seenAt = Date.now();
    async function next() {
      // A frame that cannot be decoded (camera still warming up) is just skipped.
      const code = await reader!.read(video.current!).catch(() => null);
      if (cancelled) return;
      const last = lastRead.current;
      const repeated = code === last.code && Date.now() - last.seenAt < SAME_CODE_PAUSE_MS;
      if (code) lastRead.current = { code, seenAt: Date.now() };
      if (code && !repeated) report.current(code);
      else timer = setTimeout(next, SCAN_INTERVAL_MS);
    }
    void next();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [reader, scanning]);

  return { video, error, ready: reader !== null };
}
