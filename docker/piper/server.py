"""Internal Bengali Piper speech service. Audio is returned as PCM WAV."""
import io
import json
import logging
import os
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from piper_tts import PiperVoice, SynthesisConfig

voice = PiperVoice.load("/models/bn_BD-google-medium.onnx")
speaker = int(os.environ.get("PIPER_SPEAKER_ID", "0"))
if not 0 <= speaker < voice.config.num_speakers:
    raise ValueError("PIPER_SPEAKER_ID is outside the model speaker range")
lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/health":
            self.send_error(404)
            return
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"ok")

    def do_POST(self):
        if self.path != "/synthesize":
            self.send_error(404)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 16000:
                self.send_error(413)
                return
            data = json.loads(self.rfile.read(size))
            text = data.get("text")
            if not isinstance(text, str) or not text.strip() or len(text) > 2000:
                self.send_error(400)
                return
            output = io.BytesIO()
            with lock, wave.open(output, "wb") as wav:
                voice.synthesize_wav(text, wav, syn_config=SynthesisConfig(speaker_id=speaker))
            audio = output.getvalue()
        except (ValueError, TypeError, json.JSONDecodeError):
            self.send_error(400)
            return
        except Exception:
            logging.exception("Bengali speech synthesis failed")
            self.send_error(500, "Speech synthesis failed")
            return
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio)))
        self.end_headers()
        self.wfile.write(audio)

    def log_message(self, *_):
        pass


ThreadingHTTPServer(("0.0.0.0", 5000), Handler).serve_forever()
