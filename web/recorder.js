// recorder.js — record a voice note in the browser and send it for transcription.
// Everything else in the page stays offline; only this path calls the server.

export function createRecorder({ onText, onState }) {
  let media = null;
  let chunks = [];
  let recorder = null;

  async function start() {
    media = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    recorder = new MediaRecorder(media, { mimeType: pickMime() });
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      media.getTracks().forEach((t) => t.stop());
      onState('reading');
      const blob = new Blob(chunks, { type: recorder.mimeType });
      try {
        const res = await fetch('/api/transcribe', { method: 'POST', body: blob });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'could not read that');
        onText(json.text || '');
        onState('done');
      } catch (err) {
        onState('error', String(err.message || err));
      }
    };
    recorder.start();
    onState('recording');
  }

  function stop() {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }

  return { start, stop, isRecording: () => recorder && recorder.state === 'recording' };
}

function pickMime() {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (const type of options) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}
