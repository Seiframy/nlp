export function bindMicrophone(onTranscript) {
  const button = document.getElementById('stylist-mic');
  const status = document.getElementById('mic-status');
  const audio = document.getElementById('mic-playback');
  const transcript = document.getElementById('mic-transcript');
  const deviceSetting = document.getElementById('microphone-setting');
  const deviceSelect = document.getElementById('select-microphone');
  let session = null;
  let audioUrl = null;
  let preparation = null;

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices || !deviceSelect) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const microphones = devices.filter((device) => device.kind === 'audioinput' && device.deviceId);
      const selected = deviceSelect.value;
      deviceSelect.replaceChildren(new Option('System default', ''));
      for (const device of microphones) {
        if (device.deviceId === 'default') continue;
        deviceSelect.add(new Option(device.label || `Microphone ${deviceSelect.length}`, device.deviceId));
      }
      if ([...deviceSelect.options].some((option) => option.value === selected)) deviceSelect.value = selected;
      deviceSetting.hidden = deviceSelect.length < 2;
    } catch {
      deviceSetting.hidden = true;
    }
  }

  refreshDevices();
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);

  function setState(state, message) {
    button.dataset.state = state;
    const shortcut = session?.mode === 'shortcut';
    button.textContent = state === 'recording'
      ? (shortcut ? 'Recording' : 'Release to stop')
      : 'Hold to record';
    status.textContent = message;
  }

  function clearPlayback() {
    audio.pause();
    audio.removeAttribute('src');
    audio.hidden = true;
    transcript.textContent = '';
    transcript.hidden = true;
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

  async function start(mode = 'hold') {
    if (session) return;
    clearPlayback();

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setState('ready', 'Microphone recording is unavailable in this browser or connection.');
      return;
    }

    const current = { mode, stream: null, recorder: null, chunks: [], released: false };
    session = current;
    setState('waiting', mode === 'shortcut'
      ? 'Waiting for microphone permission. Esc cancels.'
      : 'Waiting for microphone permission. Keep holding to record.');

    try {
      const deviceId = deviceSelect?.value;
      const audioConstraints = deviceId ? { deviceId: { exact: deviceId } } : true;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      refreshDevices();
      if (session !== current) {
        releaseStream(stream);
        return;
      }

      if (current.released) {
        releaseStream(stream);
        session = null;
        setState('ready', mode === 'shortcut'
          ? 'Microphone access allowed. Press Ctrl + < again.'
          : 'Microphone access allowed. Hold again to record.');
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

      recorder.addEventListener('stop', async () => {
        releaseStream(stream);
        if (session !== current) return;
        if (!current.released) {
          session = null;
          setState('ready', 'Recording interrupted. Please try again.');
          return;
        }

        const type = current.chunks[0]?.type || recorder.mimeType;
        const payload = new Blob(current.chunks, { type });
        if (!payload.size || current.duration < 150) {
          session = null;
          setState('ready', 'Recording is empty or too short. Hold to record again.');
          return;
        }

        audioUrl = URL.createObjectURL(payload);
        audio.src = audioUrl;
        audio.hidden = false;
        setState('waiting', 'Transcribing recording...');
        try {
          const response = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': payload.type || 'application/octet-stream' },
            body: payload,
          });
          const result = await response.json().catch(() => null);
          if (!response.ok || !result) {
            throw new Error(typeof result?.detail === 'string' ? result.detail : 'Transcription service unavailable. Check the Python backend.');
          }
          if (typeof result.text !== 'string' || !result.text.trim()) {
            throw new Error('No speech was recognized.');
          }
          if (session !== current) return;
          transcript.textContent = result.text;
          transcript.hidden = false;
          setState('waiting', 'Styling your request...');
          const applied = await onTranscript(result.text);
          if (session !== current) return;
          setState('completed', applied
            ? 'Garment applied. Hold to record again.'
            : 'Current garment kept. See the stylist reply above.');
        } catch (error) {
          if (session === current) {
            const message = error instanceof TypeError ? 'Could not reach the transcription service. Check the Python backend.' : error.message;
            setState('completed', message || 'Transcription failed. Try again.');
          }
        } finally {
          if (session === current) session = null;
        }
      });

      recorder.start();
      current.startedAt = performance.now();
      setState('recording', mode === 'shortcut'
        ? 'Recording... Ctrl + < stops. Esc cancels.'
        : 'Recording... release to stop.');
      // Start loading the local model during the first recording, not after release.
      if (!preparation) {
        preparation = fetch('/api/transcribe/prepare', { method: 'POST' })
          .then((response) => {
            if (!response.ok) preparation = null;
          })
          .catch(() => {
            preparation = null;
          });
      }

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
      setState('waiting', session.mode === 'shortcut'
        ? 'Waiting for microphone permission. Press Ctrl + < once allowed.'
        : 'Waiting for microphone permission. Hold again once allowed.');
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
  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.isComposing) return;

    if (event.key === 'Escape' && session && !session.released) {
      event.preventDefault();
      pointerId = null;
      heldKey = null;
      cancel('Recording cancelled.');
      return;
    }

    // Comma is the physical key for Ctrl + <, independent of keyboard layout.
    if (event.code !== 'Comma' || !event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target?.isContentEditable || event.target?.closest?.('input, textarea, select')) return;
    if (pointerId !== null || heldKey !== null) return;

    if (session?.mode === 'shortcut' && !session.released) {
      event.preventDefault();
      stop();
    } else if (!session) {
      event.preventDefault();
      start('shortcut');
    }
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
