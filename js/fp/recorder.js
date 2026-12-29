/* global Dune2 */
/** Records the first-person canvas together with the game audio and saves it as a video file. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  // H.264 with AAC plays in QuickTime; WebM is the fallback.
  const MP4 = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2'];
  const WEBM = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  // Hardware H.264 encoders reject very large frames, such as a full Retina canvas.
  const MAX_SIDE = 1920;
  const MAX_PIXELS = 1920 * 1080;

  let rec = null;

  /** Candidate formats, best first. */
  function formats() {
    const ok = (list) => (global.MediaRecorder.isTypeSupported ? list.find((t) => global.MediaRecorder.isTypeSupported(t)) : undefined);
    const out = [ok(MP4), ok(WEBM)].filter(Boolean);
    return out.length ? out : [ok(['video/mp4']) || ''];
  }

  /** Output size for a source frame: scaled down to fit, with even sides. */
  function fit(w, h) {
    const k = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
    return [Math.max(2, Math.floor((w * k) / 2) * 2), Math.max(2, Math.floor((h * k) / 2) * 2)];
  }

  function fileName(type) {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    return `dune2v-${stamp}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
  }

  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  function release(tracks) {
    for (const t of tracks) t.stop();
  }

  function finish(r, name) {
    if (rec === r) rec = null;
    if (r.done) r.done(name);
  }

  /** Starts an encoder on the next untried format. */
  function begin(r) {
    while (r.formats.length) {
      const type = r.formats.shift();
      const tracks = [];
      try {
        tracks.push(...r.out.captureStream(60).getVideoTracks());
        const audio = D.FPAudio && D.FPAudio.capture ? D.FPAudio.capture() : null;
        if (audio) tracks.push(audio);
        const opts = { videoBitsPerSecond: 10000000, audioBitsPerSecond: 160000 };
        if (type) opts.mimeType = type;
        const mr = new MediaRecorder(new MediaStream(tracks), opts);
        const chunks = [];
        let failed = false;
        mr.ondataavailable = (e) => {
          if (e.data && e.data.size) chunks.push(e.data);
        };
        mr.onerror = (e) => {
          if (failed) return;
          failed = true;
          console.warn('Recording error', type, e && e.error);
          if (mr.state !== 'inactive') mr.stop();
          release(tracks);
          // An encoder that refuses up front gives way to the next format.
          const early = performance.now() - r.at < 3000;
          if (rec === r && early && begin(r)) return;
          finish(r, null);
        };
        mr.onstop = () => {
          release(tracks);
          if (failed) return;
          const mime = mr.mimeType || type || 'video/webm';
          const blob = new Blob(chunks, { type: mime });
          if (!blob.size) return finish(r, null);
          const name = fileName(mime);
          save(blob, name);
          finish(r, name);
        };
        mr.start(1000);
        r.mr = mr;
        r.at = performance.now();
        return true;
      } catch (e) {
        console.warn('Recording failed to start', type, e);
        release(tracks);
      }
    }
    return false;
  }

  D.FPRecorder = {
    supported() {
      return !!(global.MediaRecorder && global.HTMLCanvasElement && HTMLCanvasElement.prototype.captureStream);
    },

    isRecording() {
      return !!rec;
    },

    /** Seconds recorded so far. */
    elapsed() {
      return rec ? (performance.now() - rec.at) / 1000 : 0;
    },

    /** Starts recording. done(name) runs once the file is saved, with null on failure. */
    start(canvas, done) {
      if (rec || !D.FPRecorder.supported()) return false;
      // Frames go through a fixed-size copy, so resizing the window cannot break the clip.
      const out = document.createElement('canvas');
      [out.width, out.height] = fit(canvas.width, canvas.height);
      const r = { src: canvas, out, g: out.getContext('2d', { alpha: false }), formats: formats(), done, mr: null, at: 0 };
      if (!begin(r)) return false;
      rec = r;
      return true;
    },

    /** Copies the frame just rendered. Call right after rendering, before the WebGL buffer clears. */
    frame() {
      if (!rec) return;
      const { src, out, g } = rec;
      const k = Math.min(out.width / src.width, out.height / src.height);
      const w = src.width * k;
      const h = src.height * k;
      if (w < out.width - 3 || h < out.height - 3) {
        g.fillStyle = '#000';
        g.fillRect(0, 0, out.width, out.height);
        g.drawImage(src, (out.width - w) / 2, (out.height - h) / 2, w, h);
      } else {
        g.drawImage(src, 0, 0, out.width, out.height);
      }
    },

    stop() {
      if (!rec) return;
      const { mr } = rec;
      rec = null;
      if (mr.state !== 'inactive') mr.stop();
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
