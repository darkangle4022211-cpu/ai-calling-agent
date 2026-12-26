import asyncio
import json
import os
import sys
from pathlib import Path
from dotenv import load_dotenv
from loguru import logger
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
import uvicorn

from pipecat.frames.frames import (
    Frame,
    InputAudioRawFrame,
    OutputAudioRawFrame,
    TranscriptionFrame,
    LLMTextFrame,
    LLMFullResponseEndFrame,
    LLMMessagesAppendFrame,
    LLMRunFrame,
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
    InterruptionFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.runner import PipelineRunner
from pipecat.pipeline.task import PipelineTask, PipelineParams
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMAssistantAggregator,
    LLMUserAggregator,
)
from pipecat.serializers.base_serializer import FrameSerializer
from pipecat.services.deepgram.stt import DeepgramSTTService
from pipecat.services.deepgram.tts import DeepgramTTSService
from pipecat.services.groq.llm import GroqLLMService
from pipecat.transports.websocket.fastapi import (
    FastAPIWebsocketParams,
    FastAPIWebsocketTransport,
)

load_dotenv()

STATIC_DIR = Path(__file__).parent / "static"

app = FastAPI(title="AuraVoice AI Calling Agent")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
async def get_index():
    return FileResponse(STATIC_DIR / "index.html")


class BrowserWebsocketSerializer(FrameSerializer):
    """Custom serializer supporting binary PCM audio and JSON telemetry/transcripts."""

    def __init__(self):
        super().__init__()
        self._audio_chunk_count = 0

    async def serialize(self, frame: Frame) -> str | bytes | None:
        if isinstance(frame, OutputAudioRawFrame):
            # Send raw audio bytes to browser
            return frame.audio
        elif isinstance(frame, TranscriptionFrame):
            if frame.text and frame.text.strip():
                logger.info(f"User STT: {frame.text}")
                return json.dumps({
                    "type": "user_transcript",
                    "text": frame.text,
                    "user_id": frame.user_id,
                })
        elif isinstance(frame, LLMTextFrame):
            if frame.text:
                return json.dumps({
                    "type": "bot_transcript_chunk",
                    "text": frame.text,
                })
        elif isinstance(frame, LLMFullResponseEndFrame):
            return json.dumps({"type": "bot_transcript_end"})
        elif isinstance(frame, BotStartedSpeakingFrame):
            logger.debug("Bot started speaking")
            return json.dumps({"type": "bot_speaking", "speaking": True})
        elif isinstance(frame, BotStoppedSpeakingFrame):
            logger.debug("Bot stopped speaking")
            return json.dumps({"type": "bot_speaking", "speaking": False})
        elif isinstance(frame, UserStartedSpeakingFrame):
            logger.debug("User started speaking")
            return json.dumps({"type": "user_speaking", "speaking": True})
        elif isinstance(frame, UserStoppedSpeakingFrame):
            logger.debug("User stopped speaking")
            return json.dumps({"type": "user_speaking", "speaking": False})
        return None

    async def deserialize(self, data: str | bytes) -> Frame | None:
        if isinstance(data, (bytes, bytearray)):
            # Incoming microphone audio (16kHz 16-bit Mono Linear PCM)
            self._audio_chunk_count += 1
            if self._audio_chunk_count % 100 == 1:
                logger.debug(f"Received audio packet #{self._audio_chunk_count} (size: {len(data)} bytes)")
            return InputAudioRawFrame(
                audio=bytes(data),
                sample_rate=16000,
                num_channels=1,
            )
        elif isinstance(data, str):
            try:
                payload = json.loads(data)
                msg_type = payload.get("type")
                if msg_type == "interrupt":
                    logger.info("User requested interrupt")
                    return InterruptionFrame()
            except Exception as e:
                logger.warning(f"Error parsing client control JSON: {e}")
        return None


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    logger.info("New browser client connected to /ws")

    deepgram_api_key = os.getenv("DEEPGRAM_API_KEY")
    groq_api_key = os.getenv("GROQ_API_KEY")

    if not deepgram_api_key or not groq_api_key:
        logger.error("Missing DEEPGRAM_API_KEY or GROQ_API_KEY in environment.")
        await websocket.close(code=1008, reason="Missing API Keys")
        return

    serializer = BrowserWebsocketSerializer()
    transport = FastAPIWebsocketTransport(
        websocket=websocket,
        params=FastAPIWebsocketParams(
            serializer=serializer,
            audio_in_enabled=True,
            audio_out_enabled=True,
            add_wav_header=False,
            session_timeout=None,
        ),
    )

    stt = DeepgramSTTService(
        api_key=deepgram_api_key,
        sample_rate=16000,
    )

    tts = DeepgramTTSService(
        api_key=deepgram_api_key,
        settings=DeepgramTTSService.Settings(voice="aura-asteria-en"),
        sample_rate=16000,
    )

    llm = GroqLLMService(
        api_key=groq_api_key,
        settings=GroqLLMService.Settings(model="qwen/qwen3.8-27b"),
    )

    system_prompt = (
        "You are an ultra-fast, friendly, professional AI calling agent. "
        "Keep your answers very short (1-2 sentences), natural, and conversational, like a human on a phone call. "
        "Never use markdown, bullet points, or emojis since your response will be spoken out loud."
    )

    messages = [{"role": "system", "content": system_prompt}]
    context = LLMContext(messages)

    user_agg = LLMUserAggregator(context)
    assistant_agg = LLMAssistantAggregator(context)

    pipeline = Pipeline([
        transport.input(),
        stt,
        user_agg,
        llm,
        tts,
        transport.output(),
        assistant_agg,
    ])

    task = PipelineTask(
        pipeline,
        params=PipelineParams(
            allow_interruptions=True,
            enable_metrics=True,
            enable_usage_metrics=True,
        ),
    )

    @transport.event_handler("on_client_connected")
    async def on_client_connected(transport, client_ws):
        logger.info("Transport client connected. Sending greeting...")
        await asyncio.sleep(0.3)
        greeting_messages = [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": "Hello!",
            },
        ]
        await task.queue_frames([
            LLMMessagesAppendFrame(messages=greeting_messages),
            LLMRunFrame(),
        ])

    runner = PipelineRunner()
    try:
        await runner.run(task)
    except WebSocketDisconnect:
        logger.info("Browser client disconnected cleanly.")
    except Exception as e:
        logger.error(f"Pipeline error during call session: {e}")
    finally:
        logger.info("Session ended.")


def main():
    port = int(os.getenv("PORT", 8765))
    host = os.getenv("HOST", "127.0.0.1")
    logger.info(f"Starting AuraVoice Calling Server on http://{host}:{port}")
    uvicorn.run("bot:app", host=host, port=port, reload=False, log_level="info")


if __name__ == "__main__":
    main()
