# AI Calling Agent (Pipecat Low-Latency Voice Bot) — Architecture & Knowledge Graph Report

- **Generated:** 2026-09-24T18:29:42Z
- **Version:** `1.8.1`
- **Architecture Pattern:** Event-Driven WebSocket Audio Pipeline with Pipecat, Deepgram & Groq
- **Total Nodes:** 11
- **Total Edges:** 12
- **Subsystem Groups:** 4

---

## 1. Executive Summary
Real-time ultra-low latency voice conversational calling agent utilizing Pipecat-AI pipeline, Deepgram STT, Groq LLM (Llama 3 8B), Deepgram TTS, and FastAPI WebSocket transport.

---

## 2. Subsystems & Component Communities

### 📦 Subsystem: FastAPI Web Server
*High-throughput asynchronous ASGI web server and WebSocket broadcaster.*

- **`bot.py`** (`entrypoint`): FastAPI application entrypoint, WebSocket /ws handler, and Pipecat runner. *(Path: `bot.py`)*
- **`.env`** (`config`): Deepgram and Groq API authentication tokens. *(Path: `.env`)*
- **`Dockerfile`** (`devops`): Docker container build specification. *(Path: `Dockerfile`)*

### 📦 Subsystem: Pipecat Pipeline Engine
*Real-time frame routing, VAD speech interruption, and audio serialization.*

- **`Pipeline & Runner`** (`core_engine`): Frame streaming pipeline, task scheduler, and speech state manager. *(Path: `pipecat.pipeline.runner`)*
- **`LLMContext Aggregator`** (`state_manager`): Manages conversation turns, system prompt persona, and message history. *(Path: `pipecat.processors.aggregators`)*

### 📦 Subsystem: AI Streaming Providers
*Deepgram STT/TTS cloud speech APIs and Groq LPU inference.*

- **`Deepgram STT`** (`ai_service`): Live streaming speech-to-text transcription engine. *(Path: `pipecat.services.deepgram.stt`)*
- **`Groq LLM (Llama-3)`** (`ai_service`): Ultra-fast low-latency generative conversational language model. *(Path: `pipecat.services.groq.llm`)*
- **`Deepgram TTS`** (`ai_service`): Neural text-to-speech audio frame synthesis provider. *(Path: `pipecat.services.deepgram.tts`)*

### 📦 Subsystem: Web Calling Dashboard
*HTML5/ES6 real-time audio visualizer and client dialer.*

- **`index.html`** (`frontend_view`): Browser calling console with connection status, mute toggle, and waveform. *(Path: `static/index.html`)*
- **`app.js`** (`frontend_logic`): Web Audio API microphone streamer and PCM WebSocket client. *(Path: `static/app.js`)*
- **`app.css`** (`styling`): Dark aesthetic styling and responsive audio pulse animation. *(Path: `static/app.css`)*

---

## 3. Communication Protocols & Edge Relationships

- **`web_ui_html`** ➜ **`web_ui_js`**: Script Exec *(Protocol: `DOM`)*
- **`web_ui_html`** ➜ **`web_ui_css`**: CSS Link *(Protocol: `DOM`)*
- **`web_ui_js`** ➜ **`bot_entry`**: WS /ws (PCM Audio) *(Protocol: `WebSocket`)*
- **`bot_entry`** ➜ **`pipecat_pipeline`**: InputAudioRawFrame *(Protocol: `Async Queue`)*
- **`pipecat_pipeline`** ➜ **`deepgram_stt`**: Audio Chunks *(Protocol: `WSS /deepgram`)*
- **`deepgram_stt`** ➜ **`llm_context`**: TranscriptionFrame *(Protocol: `Frame Event`)*
- **`llm_context`** ➜ **`groq_llm`**: LLMMessagesAppendFrame *(Protocol: `Groq REST`)*
- **`groq_llm`** ➜ **`deepgram_tts`**: LLMTextFrame *(Protocol: `Frame Event`)*
- **`deepgram_tts`** ➜ **`pipecat_pipeline`**: OutputAudioRawFrame *(Protocol: `WSS /tts`)*
- **`pipecat_pipeline`** ➜ **`bot_entry`**: Synthetic Audio *(Protocol: `WebSocket`)*
- **`bot_entry`** ➜ **`web_ui_js`**: Binary Audio Frame *(Protocol: `WebSocket`)*
- **`bot_entry`** ➜ **`env_config`**: load_dotenv() *(Protocol: `File I/O`)*

---

## 4. End-to-End Data & Lifecycle Flows

### 🔄 Real-Time Conversational Turn
- 1. User speaks into browser microphone; Web Audio API captures PCM 16kHz
- 2. app.js streams binary audio frames over WebSocket to FastAPI /ws endpoint
- 3. Pipecat pipeline dispatches frames to Deepgram STT service
- 4. Deepgram produces final transcription; user aggregator updates conversation context
- 5. Context is dispatched to Groq LPU engine running Llama-3 for instantaneous token streaming
- 6. Generated text tokens piped directly to Deepgram TTS for streaming audio synthesis
- 7. Audio playback frames streamed back to browser and rendered smoothly via Web Audio API
