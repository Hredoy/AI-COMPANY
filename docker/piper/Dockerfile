FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir piper-tts==1.9.2
WORKDIR /app
RUN mkdir -p /models && python -c "import urllib.request; base='https://huggingface.co/rhasspy/piper-voices/resolve/main/bn/bn_BD/google/medium/'; files=['bn_BD-google-medium.onnx','bn_BD-google-medium.onnx.json','MODEL_CARD']; [urllib.request.urlretrieve(base+f, '/models/'+f) for f in files]"
COPY server.py .
USER 65534:65534
EXPOSE 5000
CMD ["python", "-u", "server.py"]
