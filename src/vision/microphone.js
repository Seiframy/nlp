export function bindMicrophone() {
  const button = document.getElementById('stylist-mic');
  const status = document.getElementById('mic-status');
  const audio = document.getElementById('mic-playback');
  let session = null;
  let audioUrl = null;

  function setState(state, message) {
    button.dataset.state = state;
    button.textContent = state === 'recording' ? 'Release to stop' : 'Hold to record';
    status.textContent = message;
  }

  function clearPlayback() {
    audio.pause();
    audio.removeAttribute('src');
    audio.hidden = true;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = null;
  }

  function releaseStream(stream) {
    stream?.getTracks().forEach((track) => track.stop());
  }

  function cancel(message) {
    if (!session) return;
    const current = session;
    session = null;
    if (current.recorder?.state === 'recording') current.recorder.stop();
    releaseStream(current.stream);
    setState('ready', message);
  }

  async function start() {
    if (session) return;
    clearPlayback();

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setState('ready', 'Microphone recording is unavailable in this browser or connection.');
      return;
    }

    const current = { stream: null, recorder: null, chunks: [], released: false };
    session = current;
    setState('waiting', 'Waiting for microphone permission. Keep holding to record.');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (session !== current) {
        releaseStream(stream);
        return;
      }

      if (current.released) {
        releaseStream(stream);
        session = null;
        setState('ready', 'Microphone access allowed. Hold again to record.');
        return;
      }

      current.stream = stream;
      const recorder = new MediaRecorder(stream);
      current.recorder = recorder;

      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size) current.chunks.push(event.data);
      });
      recorder.addEventListener('error', () => {
        if (session === current) cancel('Recording interrupted. Please try again.');
      });
      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => {
          if (session === current && !current.released) cancel('Microphone disconnected. Please try again.');
        });
      }

      recorder.addEventListener('stop', () => {
        releaseStream(stream);
        if (session !== current) return;
        session = null;

        if (!current.released) {
          setState('ready', 'Recording interrupted. Please try again.');
          return;
        }

        const type = current.chunks[0]?.type || recorder.mimeType;
        const payload = new Blob(current.chunks, { type });
        if (!payload.size || current.duration < 150) {
          setState('ready', 'Recording is empty or too short. Hold to record again.');
          return;
        }

        audioUrl = URL.createObjectURL(payload);
        audio.src = audioUrl;
        audio.hidden = false;
        setState('completed', `Recording complete (${payload.type || 'unknown format'}). Listen below.`);
      });

      recorder.start();
      current.startedAt = performance.now();
      setState('recording', 'Recording... release to stop.');
    } catch (error) {
      if (session !== current) return;
      const denied = error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError';
      cancel(denied ? 'Microphone permission denied. Allow access and try again.' : 'Could not start the microphone. Please try again.');
    }
  }

  function stop() {
    if (!session || session.released) return;
    if (!session.recorder) {
      session.released = true;
      setState('waiting', 'Waiting for microphone permission. Hold again once allowed.');
      return;
    }

    session.released = true;
    session.duration = performance.now() - session.startedAt;
    if (session.recorder.state !== 'recording') {
      cancel('Recording interrupted. Please try again.');
      return;
    }
    setState('waiting', 'Finishing recording...');
    session.recorder.stop();
    releaseStream(session.stream);
  }

  let pointerId = null;
  let heldKey = null;

  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointerId !== null || heldKey !== null || session) return;
    event.preventDefault();
    pointerId = event.pointerId;
    button.setPointerCapture(pointerId);
    start();
  });
  button.addEventListener('pointerup', (event) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    stop();
  });

  function interrupt() {
    pointerId = null;
    heldKey = null;
    if (session && !session.recorder) stop();
    else if (!session?.released) cancel('Recording interrupted. Please try again.');
  }

  button.addEventListener('pointercancel', (event) => {
    if (event.pointerId === pointerId) interrupt();
  });
  button.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === pointerId) interrupt();
  });
  button.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (event.repeat || pointerId !== null || heldKey !== null || session) return;
    heldKey = event.key;
    start();
  });
  button.addEventListener('keyup', (event) => {
    if (event.key !== heldKey) return;
    event.preventDefault();
    heldKey = null;
    stop();
  });
  button.addEventListener('blur', () => {
    if (heldKey !== null) interrupt();
  });
  window.addEventListener('blur', interrupt);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interrupt();
  });
  window.addEventListener('pagehide', () => {
    cancel('Recording interrupted. Please try again.');
    clearPlayback();
    setState('ready', 'Ready to record.');
  });
}
