// Luftbild-Kacheln der Landesvermessungen (Bayern, Österreich) sind außerhalb des eigenen Landes weiß statt leer.
// Übereinander gelegt würden sie sich so gegenseitig verdecken. Dieser Worker lädt die Kachel und macht reines Weiß
// durchsichtig – darunter liegt dann das Luftbild des Nachbarlands bzw. Sentinel-2.
// Schneller Weg: ohne nennenswerte weiße Fläche (< 2 %, z. B. helle Dächer) bleibt die Kachel unverändert.

const ctx = self as unknown as Worker;

ctx.onmessage = async (e: MessageEvent<{ id: number; url: string }>) => {
  const { id, url } = e.data;
  try {
    const res = await fetch(url);
    if (!res.ok) { ctx.postMessage({ id, empty: true }); return; }
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const w = bmp.width, h = bmp.height;
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    bmp.close();
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    let white = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] >= 252 && d[i + 1] >= 252 && d[i + 2] >= 252) white++;
    const n = w * h;
    if (white < n * 0.02) { const buf = await blob.arrayBuffer(); ctx.postMessage({ id, buf }, [buf]); return; }
    if (white > n * 0.995) { ctx.postMessage({ id, empty: true }); return; }
    for (let i = 0; i < d.length; i += 4) if (d[i] >= 252 && d[i + 1] >= 252 && d[i + 2] >= 252) d[i + 3] = 0;
    g.putImageData(img, 0, 0);
    const out = await (await c.convertToBlob({ type: 'image/webp', quality: 0.85 })).arrayBuffer();
    ctx.postMessage({ id, buf: out }, [out]);
  } catch (err) {
    ctx.postMessage({ id, error: String(err) });
  }
};
