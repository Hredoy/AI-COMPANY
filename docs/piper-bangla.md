# Local Bengali speech

The web service sends Bengali speech text to the private Piper service over the
internal Docker speech network. The model runs on CPU. No Azure key is required
for Bengali synthesis. Browser speech recognition remains controlled by the
browser and may use an online service.

Build and start from the project root

    docker compose up -d --build web piper

The first build downloads the Piper package and the Bengali model from
https://huggingface.co/rhasspy/piper-voices/tree/main/bn/bn_BD/google/medium
The model card lists 16 speakers. Set PIPER_SPEAKER_ID in compose.yaml to a
number from 0 to 15 and rebuild/recreate the service to change the speaker.
Open JARVIS, select Bangla, and use Test voice.

Piper is GPL-3.0-or-later. The Bengali model card lists the OpenSLR 37 dataset
under CC BY-SA 4.0 and the CMU Indic license. The model card is included in
the image at /models/MODEL_CARD. Review the upstream licenses before redistribution.

Piper source: https://github.com/OHF-Voice/piper1-gpl
Model attribution and licenses:
https://huggingface.co/rhasspy/piper-voices/blob/main/bn/bn_BD/google/medium/MODEL_CARD
