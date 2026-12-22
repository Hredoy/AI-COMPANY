<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;

/** Azure AI Speech over REST: short-audio recognition and neural voices. */
class Speech
{
    public const LANGUAGES = ['bn-IN', 'en-US'];

    public static function piperConfigured(): bool
    {
        return (bool) config('services.piper_speech.url');
    }

    public static function azureConfigured(): bool
    {
        return (bool) (config('services.azure_speech.key') && config('services.azure_speech.region'));
    }

    public static function configured(): bool
    {
        return self::piperConfigured() || self::azureConfigured();
    }

    public static function mimeType(string $text): string
    {
        return self::piperConfigured() && preg_match('/\p{Bengali}/u', $text) ? 'audio/wav' : 'audio/mpeg';
    }
    /** @param string $wav 16 kHz mono PCM, up to 60 seconds */
    public static function transcribe(string $wav, string $language): string
    {
        self::ensureConfigured();
        $region = config('services.azure_speech.region');
        $endpoint = config('services.azure_speech.endpoint');
        $base = $endpoint ? rtrim($endpoint, '/').'/stt' : "https://$region.stt.speech.microsoft.com";

        $response = Http::withHeaders(['Ocp-Apim-Subscription-Key' => config('services.azure_speech.key'), 'Accept' => 'application/json'])
            ->withBody($wav, 'audio/wav; codecs=audio/pcm; samplerate=16000')
            ->timeout(30)
            ->post("$base/speech/recognition/conversation/cognitiveservices/v1?language=$language");
        abort_if($response->failed(), 502, "Speech service error ({$response->status()}).");

        $text = $response->json('RecognitionStatus') === 'Success' ? trim((string) $response->json('DisplayText')) : '';
        abort_if($text === '', 422, 'I did not catch that. Check the language button and try again.');

        return $text;
    }

    public static function synthesize(string $text): string
    {
        if (self::piperConfigured() && preg_match('/\p{Bengali}/u', $text)) {
            $url = rtrim(config('services.piper_speech.url'), '/');
            $response = Http::timeout(90)->post("$url/synthesize", ['text' => mb_substr($text, 0, 2000)]);
            abort_if($response->failed(), 502, 'Local Bengali speech service failed.');

            return $response->body();
        }
        self::ensureConfigured();
        $voice = preg_match('/\p{Bengali}/u', $text) ? 'bn-BD-NabanitaNeural' : 'en-US-JennyNeural';
        $ssml = "<speak version='1.0' xml:lang='".substr($voice, 0, 5)."'><voice name='$voice'>"
            .htmlspecialchars(mb_substr($text, 0, 2000), ENT_XML1 | ENT_QUOTES, 'UTF-8').'</voice></speak>';
        $region = config('services.azure_speech.region');

        $response = Http::withHeaders([
            'Ocp-Apim-Subscription-Key' => config('services.azure_speech.key'),
            'X-Microsoft-OutputFormat' => 'audio-24khz-48kbitrate-mono-mp3',
            'User-Agent' => 'company-app',
        ])->withBody($ssml, 'application/ssml+xml')->timeout(30)->post("https://$region.tts.speech.microsoft.com/cognitiveservices/v1");
        abort_if($response->failed(), 502, "Speech service error ({$response->status()}).");

        return $response->body();
    }

    private static function ensureConfigured(): void
    {
        abort_unless(self::azureConfigured(), 503, 'Voice is not set up: add AZURE_SPEECH_KEY and AZURE_SPEECH_REGION to .env.');
        // The region goes into a host name.
        abort_unless((bool) preg_match('/^[a-z0-9]+$/', config('services.azure_speech.region')), 503, 'AZURE_SPEECH_REGION looks wrong.');
    }
}
