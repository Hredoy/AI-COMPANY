<?php

namespace Tests\Feature;

use App\Services\Speech;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class BengaliSpeechTest extends TestCase
{
    public function test_bengali_uses_local_piper_and_returns_wav(): void
    {
        config(['services.piper_speech.url' => 'http://piper:5000', 'services.azure_speech.key' => null]);
        Http::fake(['http://piper:5000/synthesize' => Http::response('RIFF-test', 200)]);

        $text = "\u{0986}\u{09AE}\u{09BF} \u{09AA}\u{09CD}\u{09B0}\u{09B8}\u{09CD}\u{09A4}\u{09C1}\u{09A4}";
        $this->assertTrue(Speech::configured());
        $this->assertSame('audio/wav', Speech::mimeType($text));
        $this->assertSame('RIFF-test', Speech::synthesize($text));
        Http::assertSent(fn ($request) => $request->url() === 'http://piper:5000/synthesize'
            && $request['text'] === $text);
    }

    public function test_piper_does_not_enable_azure_transcription(): void
    {
        config(['services.piper_speech.url' => 'http://piper:5000', 'services.azure_speech.key' => null]);
        $this->assertTrue(Speech::piperConfigured());
        $this->assertFalse(Speech::azureConfigured());
    }
}
