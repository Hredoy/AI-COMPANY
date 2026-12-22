<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class VoiceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.azure_speech' => ['key' => 'k', 'region' => 'southeastasia', 'endpoint' => null]]);
        // These tests cover the Azure path; a local Piper service would answer Bangla instead.
        config(['services.piper_speech.url' => null]);
        Http::preventStrayRequests();
        $this->actingAs($this->owner());
    }

    private function azure(array $heard = ['RecognitionStatus' => 'Success', 'DisplayText' => 'আজকের কাজ বলো']): void
    {
        Http::fake([
            'southeastasia.stt.speech.microsoft.com/*' => Http::response($heard),
            'southeastasia.tts.speech.microsoft.com/*' => Http::response('mp3-bytes'),
        ]);
    }

    private function speak(string $language = 'bn-IN')
    {
        $audio = UploadedFile::fake()->createWithContent('a.wav', 'RIFF....WAVEdata');

        return $this->post('/api/voice', ['audio' => $audio, 'language' => $language], ['Accept' => 'application/json']);
    }

    private function answer(): void
    {
        $job = $this->runner('claim')->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode([
            'display_text' => 'আজ ২টা কাজ', 'speech_text' => 'আজ দুইটা কাজ <আছে>', 'title' => 't', 'goal' => 'g',
            'success_test' => 's', 'priority' => 'normal', 'deadline' => null, 'category' => 'c', 'question' => null,
        ])])->assertOk();
    }

    public function test_a_spoken_command_is_transcribed_and_gets_a_spoken_reply(): void
    {
        $this->azure();
        $this->speak()->assertCreated()->assertJsonPath('transcript', 'আজকের কাজ বলো');
        $this->answer();

        $messages = $this->getJson('/api/state')->json('messages');
        $this->assertSame(['voice', 'voice'], array_column($messages, 'source'));
        $this->assertSame('আজ ২টা কাজ', $messages[1]['text']);

        $this->get("/api/messages/{$messages[1]['id']}/speech")->assertOk()->assertHeader('Content-Type', 'audio/mpeg');
        Http::assertSent(fn (Request $r) => str_contains($r->url(), 'language=bn-IN'));
        Http::assertSent(fn (Request $r) => str_contains($r->body(), 'bn-BD-NabanitaNeural')
            && str_contains($r->body(), 'দুইটা কাজ &lt;আছে&gt;'));
    }

    public function test_speech_heard_by_the_browser_gets_text_to_read_aloud(): void
    {
        $this->postJson('/api/chat', ['text' => 'আজকের কাজ', 'source' => 'voice'])->assertCreated();
        $this->answer();
        $reply = $this->getJson('/api/state')->json('messages.1');
        $this->assertSame('voice', $reply['source']);
        $this->assertSame('আজ দুইটা কাজ <আছে>', $reply['speech_text']);
        $this->postJson('/api/chat', ['text' => 'x', 'source' => 'admin'])->assertUnprocessable();
    }

    public function test_a_typed_reply_can_also_be_read_aloud(): void
    {
        $this->azure();
        $this->postJson('/api/chat', ['text' => 'hi'])->assertCreated();
        $this->answer();
        $reply = $this->getJson('/api/state')->json('messages.1.id');
        $this->get("/api/messages/$reply/speech")->assertOk()->assertHeader('Content-Type', 'audio/mpeg');
        // Emon's own message is not a reply.
        $mine = $this->getJson('/api/state')->json('messages.0.id');
        $this->getJson("/api/messages/$mine/speech")->assertNotFound();
    }

    public function test_silence_wrong_language_or_missing_key_creates_no_task(): void
    {
        $this->azure(['RecognitionStatus' => 'NoMatch']);
        $this->speak()->assertUnprocessable();
        $this->speak('fr-FR')->assertUnprocessable();
        config(['services.azure_speech.key' => null]);
        $this->speak()->assertStatus(503);
        $this->assertCount(0, $this->getJson('/api/state')->json('tasks'));
    }

    public function test_the_kill_switch_blocks_voice_before_any_audio_leaves(): void
    {
        Http::fake();
        $this->postJson('/api/kill', ['on' => true]);
        $this->speak()->assertStatus(423);
        Http::assertNothingSent();
    }
}
