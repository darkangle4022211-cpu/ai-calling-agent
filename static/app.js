// AuraVoice AI Calling Agent - Client Audio & WebSocket Manager
(() => {
  // DOM Elements
  const btnCall = document.getElementById('btnCall');
  const callBtnText = document.getElementById('callBtnText');
  const iconCall = document.getElementById('iconCall');
  const btnMute = document.getElementById('btnMute');
  const muteLabel = document.getElementById('muteLabel');
  const iconMicOn = document.getElementById('iconMicOn');
  const iconMicOff = document.getElementById('iconMicOff');
  const btnInterrupt = document.getElementById('btnInterrupt');
  const callTimer = document.getElementById('callTimer');
  const statusBadge = document.getElementById('connectionStatusBadge');
  const statusText = document.getElementById('statusText');
  const aiOrb = document.getElementById('aiOrb');
  const orbStateLabel = document.getElementById('orbStateLabel');
  const visualizerCanvas = document.getElementById('visualizerCanvas');
  const chatMessages = document.getElementById('chatMessages');
  const emptyStatePlaceholder = document.getElementById('emptyStatePlaceholder');
  const typingIndicator = document.getElementById('typingIndicator');
  const btnClearChat = document.getElementById('btnClearChat');
  const btnSettings = document.getElementById('btnSettings');
  const btnCloseSettings = document.getElementById('btnCloseSettings');
  const btnSaveSettings = document.getElementById('btnSaveSettings');
  const settingsModal = document.getElementById('settingsModal');
  const personaSelect = document.getElementById('personaSelect');
  const voiceSelect = document.getElementById('voiceSelect');
  const customPrompt = document.getElementById('customPrompt');
  const activePersonaName = document.getElementById('activePersonaName');
  const metricVoiceName = document.getElementById('metricVoiceName');

  const canvasCtx = visualizerCanvas.getContext('2d');

  // Audio & WebSocket State
  let ws = null;
  let audioCtx = null;
  let micStream = null;
  let micSourceNode = null;
  let processorNode = null;
  let analyserNode = null;
  let isCallActive = false;
  let isMuted = false;
  let callStartTime = null;
  let timerInterval = null;
  let nextPlayTime = 0;
  let activeAudioSources = [];

  // Persona Presets
  const PERSONA_PRESETS = {
    support: {
      name: 'Customer Support Assistant',
      prompt: 'You are an ultra-fast, friendly customer support agent. Be concise, direct, and conversational. Keep responses short (1-2 sentences), like a real phone conversation. Avoid markdown, bullet points, or emojis.'
    },
    sales: {
      name: 'Sales & Booking Specialist',
      prompt: 'You are an energetic, friendly sales specialist. Greet the user warmly, answer questions briefly, and guide them to booking a call. Keep answers natural, short, and conversational without markdown or emojis.'
    },
    assistant: {
      name: 'Executive Voice Assistant',
      prompt: 'You are an ultra-efficient executive assistant. Provide direct, crisp, and actionable answers. Speak in a confident tone with replies under 2 sentences.'
    },
    casual: {
      name: 'Conversational Companion',
      prompt: 'You are a warm, witty conversational companion on a voice call. Speak naturally, keep replies short, and maintain a relaxed tone without bullet points.'
    },
    custom: {
      name: 'Custom Persona',
      prompt: 'You are a helpful, ultra-low latency voice AI assistant. Keep responses natural, concise, and friendly.'
    }
  };

  let currentPersonaKey = 'support';
  let currentVoice = 'aura-asteria-en';

  customPrompt.value = PERSONA_PRESETS.support.prompt;
  activePersonaName.textContent = PERSONA_PRESETS.support.name;

  personaSelect.addEventListener('change', (e) => {
    const key = e.target.value;
    if (PERSONA_PRESETS[key]) {
      customPrompt.value = PERSONA_PRESETS[key].prompt;
    }
  });

  btnSettings.addEventListener('click', () => settingsModal.classList.remove('hidden'));
  btnCloseSettings.addEventListener('click', () => settingsModal.classList.add('hidden'));
  btnSaveSettings.addEventListener('click', () => {
    currentPersonaKey = personaSelect.value;
    currentVoice = voiceSelect.value;
    activePersonaName.textContent = personaSelect.options[personaSelect.selectedIndex].text.split('(')[0].trim();
    metricVoiceName.textContent = voiceSelect.options[voiceSelect.selectedIndex].text.split('(')[0].trim();
    settingsModal.classList.add('hidden');

    if (isCallActive && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'update_config',
        voice: currentVoice,
        prompt: customPrompt.value
      }));
    }
  });

  btnClearChat.addEventListener('click', () => {
    chatMessages.innerHTML = '';
    chatMessages.appendChild(emptyStatePlaceholder);
    emptyStatePlaceholder.classList.remove('hidden');
  });

  btnCall.addEventListener('click', () => {
    if (!isCallActive) {
      startCall();
    } else {
      endCall();
    }
  });

  btnMute.addEventListener('click', () => {
    if (!micStream) return;
    isMuted = !isMuted;
    micStream.getAudioTracks().forEach(track => track.enabled = !isMuted);
    if (isMuted) {
      iconMicOn.classList.add('hidden');
      iconMicOff.classList.remove('hidden');
      muteLabel.textContent = 'Unmute';
      setOrbState('muted', 'Microphone Muted');
    } else {
      iconMicOn.classList.remove('hidden');
      iconMicOff.classList.add('hidden');
      muteLabel.textContent = 'Mute';
      setOrbState('listening', 'Listening to you...');
    }
  });

  btnInterrupt.addEventListener('click', () => {
    interruptBot();
  });

  function interruptBot() {
    stopAllAudioPlayback();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'interrupt' }));
    }
    setOrbState('listening', 'Interrupted. Listening...');
  }

  function setOrbState(state, caption) {
    aiOrb.className = `ai-orb state-${state}`;
    orbStateLabel.textContent = caption || '';
    
    statusBadge.className = 'status-badge';
    if (state === 'idle') {
      statusBadge.classList.add('status-idle');
      statusText.textContent = 'Ready';
    } else if (state === 'speaking') {
      statusBadge.classList.add('status-speaking');
      statusText.textContent = 'AI Speaking';
    } else if (state === 'listening') {
      statusBadge.classList.add('status-connected');
      statusText.textContent = 'Listening';
    } else if (state === 'thinking') {
      statusBadge.classList.add('status-speaking');
      statusText.textContent = 'Thinking';
    } else if (state === 'connecting') {
      statusBadge.classList.add('status-idle');
      statusText.textContent = 'Connecting';
    } else if (state === 'muted') {
      statusBadge.classList.add('status-idle');
      statusText.textContent = 'Muted';
    }
  }

  // Downsample Float32 AudioBuffer to 16kHz Int16 PCM
  function downsampleTo16kHzPCM(inputBuffer, inputSampleRate) {
    if (inputSampleRate === 16000) {
      const output = new Int16Array(inputBuffer.length);
      for (let i = 0; i < inputBuffer.length; i++) {
        const s = Math.max(-1, Math.min(1, inputBuffer[i]));
        output[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }
      return output;
    }

    const ratio = inputSampleRate / 16000;
    const newLength = Math.round(inputBuffer.length / ratio);
    const output = new Int16Array(newLength);
    let offsetBuffer = 0;

    for (let i = 0; i < newLength; i++) {
      const nextOffsetBuffer = Math.round((i + 1) * ratio);
      let sum = 0;
      let count = 0;
      for (let j = offsetBuffer; j < nextOffsetBuffer && j < inputBuffer.length; j++) {
        sum += inputBuffer[j];
        count++;
      }
      const avg = count > 0 ? sum / count : 0;
      const s = Math.max(-1, Math.min(1, avg));
      output[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      offsetBuffer = nextOffsetBuffer;
    }
    return output;
  }

  // Start Call
  async function startCall() {
    try {
      setOrbState('connecting', 'Connecting to AI voice agent...');
      btnCall.disabled = true;

      // AudioContext creation
      const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioCtxClass();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      console.log(`AudioContext initialized at sampleRate: ${audioCtx.sampleRate}`);

      // Capture Microphone
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      // Connect WebSocket
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        console.log('WebSocket connected successfully to /ws');
        isCallActive = true;
        btnCall.disabled = false;
        btnCall.classList.add('btn-call-active');
        callBtnText.textContent = 'End Call';
        btnMute.disabled = false;
        btnInterrupt.disabled = false;

        startTimer();
        setupAudioProcessing();
        setOrbState('listening', 'Connected. Speak anytime!');
        emptyStatePlaceholder.classList.add('hidden');

        // Send start signal
        ws.send(JSON.stringify({
          type: 'start_call',
          voice: currentVoice,
          prompt: customPrompt.value
        }));
      };

      ws.onmessage = (event) => {
        if (typeof event.data === 'string') {
          try {
            const data = JSON.parse(event.data);
            handleJsonMessage(data);
          } catch (e) {
            console.error('Error parsing JSON message:', e);
          }
        } else if (event.data instanceof ArrayBuffer) {
          playAudioBuffer(event.data);
        }
      };

      ws.onclose = () => {
        console.log('WebSocket connection closed.');
        endCall();
      };

      ws.onerror = (err) => {
        console.error('WebSocket error:', err);
        endCall();
      };

    } catch (err) {
      console.error('Failed to start call:', err);
      alert(`Could not start audio call: ${err.message}`);
      endCall();
    }
  }

  // End Call
  function endCall() {
    isCallActive = false;
    btnCall.disabled = false;
    btnCall.classList.remove('btn-call-active');
    callBtnText.textContent = 'Start Call';
    btnMute.disabled = true;
    btnInterrupt.disabled = true;
    isMuted = false;
    iconMicOn.classList.remove('hidden');
    iconMicOff.classList.add('hidden');
    muteLabel.textContent = 'Mute';

    stopTimer();
    stopAllAudioPlayback();

    if (micStream) {
      micStream.getTracks().forEach(t => t.stop());
      micStream = null;
    }

    if (processorNode) {
      processorNode.disconnect();
      processorNode = null;
    }

    if (micSourceNode) {
      micSourceNode.disconnect();
      micSourceNode = null;
    }

    if (audioCtx && audioCtx.state !== 'closed') {
      audioCtx.close();
      audioCtx = null;
    }

    if (ws) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
      ws = null;
    }

    setOrbState('idle', 'Call Ended. Click Start Call to Begin');
    typingIndicator.classList.add('hidden');
  }

  // Setup Microphone Processing & Streaming
  function setupAudioProcessing() {
    micSourceNode = audioCtx.createMediaStreamSource(micStream);
    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 256;
    micSourceNode.connect(analyserNode);

    // Buffer size 2048 for solid downsampling chunk sizes
    processorNode = audioCtx.createScriptProcessor(2048, 1, 1);

    processorNode.onaudioprocess = (e) => {
      if (!isCallActive || isMuted || !ws || ws.readyState !== WebSocket.OPEN) return;

      const inputData = e.inputBuffer.getChannelData(0);
      const pcm16 = downsampleTo16kHzPCM(inputData, audioCtx.sampleRate);

      if (pcm16.length > 0) {
        ws.send(pcm16.buffer);
      }
    };

    // Route processorNode through a muted gain node to destination to prevent feedback echo
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    micSourceNode.connect(processorNode);
    processorNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    drawVisualizer();
  }

  // Play Incoming Audio (16kHz PCM16)
  function playAudioBuffer(arrayBuffer) {
    if (!audioCtx || audioCtx.state === 'closed') return;

    const pcm16 = new Int16Array(arrayBuffer);
    if (pcm16.length === 0) return;

    const audioBuffer = audioCtx.createBuffer(1, pcm16.length, 16000);
    const channelData = audioBuffer.getChannelData(0);
    for (let i = 0; i < pcm16.length; i++) {
      channelData[i] = pcm16[i] / 32768.0;
    }

    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(audioCtx.destination);

    const currentTime = audioCtx.currentTime;
    if (nextPlayTime < currentTime) {
      nextPlayTime = currentTime + 0.02;
    }

    source.start(nextPlayTime);
    nextPlayTime += audioBuffer.duration;

    activeAudioSources.push(source);
    source.onended = () => {
      activeAudioSources = activeAudioSources.filter(s => s !== source);
      if (activeAudioSources.length === 0 && isCallActive && !isMuted) {
        setOrbState('listening', 'Listening to you...');
      }
    };

    setOrbState('speaking', 'AI Speaking...');
  }

  function stopAllAudioPlayback() {
    activeAudioSources.forEach(source => {
      try { source.stop(); } catch (e) {}
    });
    activeAudioSources = [];
    if (audioCtx) {
      nextPlayTime = audioCtx.currentTime;
    }
  }

  // Handle Incoming JSON Events
  let currentBotBubble = null;

  function handleJsonMessage(msg) {
    console.log('Incoming event:', msg);
    if (msg.type === 'user_transcript') {
      if (msg.text && msg.text.trim()) {
        appendChatMessage('user', msg.text.trim());
        typingIndicator.classList.remove('hidden');
        setOrbState('thinking', 'AI is thinking...');
      }
    } else if (msg.type === 'bot_transcript_chunk' || msg.type === 'bot_transcript') {
      typingIndicator.classList.add('hidden');
      if (!currentBotBubble) {
        currentBotBubble = appendChatMessage('bot', msg.text);
      } else {
        const textSpan = currentBotBubble.querySelector('.bubble-text');
        if (textSpan) {
          textSpan.textContent += msg.text;
        }
      }
      chatMessages.scrollTop = chatMessages.scrollHeight;
    } else if (msg.type === 'bot_transcript_end') {
      currentBotBubble = null;
      typingIndicator.classList.add('hidden');
    } else if (msg.type === 'bot_speaking') {
      if (msg.speaking) {
        setOrbState('speaking', 'AI Speaking...');
      } else {
        if (isCallActive && !isMuted) {
          setOrbState('listening', 'Listening to you...');
        }
      }
    } else if (msg.type === 'user_speaking') {
      if (msg.speaking) {
        stopAllAudioPlayback();
        currentBotBubble = null;
        setOrbState('listening', 'Listening to you...');
      }
    } else if (msg.type === 'state') {
      setOrbState(msg.state);
    }
  }

  function appendChatMessage(sender, text) {
    emptyStatePlaceholder.classList.add('hidden');

    const bubble = document.createElement('div');
    bubble.className = `chat-bubble bubble-${sender}`;

    const timeString = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const senderName = sender === 'user' ? 'You' : 'Aura AI';

    bubble.innerHTML = `
      <div class="bubble-header">
        <span>${senderName}</span>
        <span>&bull;</span>
        <span>${timeString}</span>
      </div>
      <div class="bubble-body">
        <span class="bubble-text">${escapeHtml(text)}</span>
      </div>
    `;

    chatMessages.appendChild(bubble);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return bubble;
  }

  function escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function startTimer() {
    callStartTime = Date.now();
    callTimer.textContent = '00:00';
    timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - callStartTime) / 1000);
      const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
      const secs = String(elapsed % 60).padStart(2, '0');
      callTimer.textContent = `${mins}:${secs}`;
    }, 1000);
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    callTimer.textContent = '00:00';
  }

  function drawVisualizer() {
    if (!analyserNode || !isCallActive) {
      canvasCtx.clearRect(0, 0, visualizerCanvas.width, visualizerCanvas.height);
      drawIdleWave();
      if (isCallActive) requestAnimationFrame(drawVisualizer);
      return;
    }

    const bufferLength = analyserNode.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    analyserNode.getByteFrequencyData(dataArray);

    canvasCtx.clearRect(0, 0, visualizerCanvas.width, visualizerCanvas.height);

    const width = visualizerCanvas.width;
    const height = visualizerCanvas.height;
    const barWidth = (width / bufferLength) * 2.5;
    let x = 0;

    for (let i = 0; i < bufferLength; i++) {
      const barHeight = (dataArray[i] / 255) * height * 0.9;

      const grad = canvasCtx.createLinearGradient(0, height, 0, 0);
      grad.addColorStop(0, 'rgba(99, 102, 241, 0.4)');
      grad.addColorStop(1, 'rgba(6, 182, 212, 0.9)');

      canvasCtx.fillStyle = grad;
      canvasCtx.fillRect(x, (height - barHeight) / 2, barWidth, Math.max(3, barHeight));

      x += barWidth + 2;
      if (x > width) break;
    }

    requestAnimationFrame(drawVisualizer);
  }

  function drawIdleWave() {
    const width = visualizerCanvas.width;
    const height = visualizerCanvas.height;
    canvasCtx.beginPath();
    canvasCtx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    canvasCtx.lineWidth = 2;
    canvasCtx.moveTo(0, height / 2);
    canvasCtx.lineTo(width, height / 2);
    canvasCtx.stroke();
  }

  drawIdleWave();
})();
