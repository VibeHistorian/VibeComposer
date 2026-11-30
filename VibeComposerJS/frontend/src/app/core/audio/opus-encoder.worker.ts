/// <reference lib="webworker" />
import opus from '@audio/encode-opus';

addEventListener('message', async ({ data }: MessageEvent<{ channels: Float32Array[]; sampleRate: number; frameCount: number }>) => {
  try {
    const encoder = await opus({ sampleRate: data.sampleRate, channels: 2, bitrate: 192 });
    try {
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      for (let start = 0; start < data.frameCount; start += 48000) {
        const end = Math.min(start + 48000, data.frameCount);
        chunks.push(new Uint8Array(encoder.encode(data.channels.map(channel => channel.subarray(start, end)))));
      }
      chunks.push(new Uint8Array(encoder.flush()));
      postMessage({ blob: new Blob(chunks, { type: 'audio/ogg; codecs=opus' }) });
    } finally {
      encoder.free();
    }
  } catch (error) {
    postMessage({ error: error instanceof Error ? error.message : 'Audio encoding failed.' });
  }
});
