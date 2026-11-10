<?php

namespace Tests\Feature;

use App\Models\Meeting;
use App\Models\Project;
use App\Models\Task;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class AttachmentTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function project(): Project
    {
        return Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
    }

    private function task(string $status = 'created'): Task
    {
        $this->as('manager');
        $id = $this->postJson('/api/v1/projects/'.$this->project()->id.'/tasks', ['title' => 'Fix login'])->assertCreated()->json('data.id');
        $t = Task::findOrFail($id);
        if ($status !== 'created') {
            $t->forceFill(['status' => $status])->save();
        }

        return $t;
    }

    private function meeting(string $status = 'planned'): Meeting
    {
        return Meeting::create(['project_id' => $this->project()->id, 'title' => 'Sync', 'goal' => 'Plan', 'status' => $status]);
    }

    private function text(string $name = 'notes.txt', string $body = "hello\nworld\n"): UploadedFile
    {
        return UploadedFile::fake()->createWithContent($name, $body);
    }

    private function upload(string $kind, string $id, UploadedFile $file)
    {
        return $this->post("/api/v1/$kind/$id/attachments", ['file' => $file], ['Accept' => 'application/json']);
    }

    public function test_a_manager_attaches_a_text_file_to_a_task_and_it_is_listed_with_a_random_stored_name(): void
    {
        $t = $this->task();
        $res = $this->upload('tasks', $t->id, $this->text('Spec v2.txt'))->assertCreated();
        $res->assertJsonPath('data.name', 'Spec v2.txt')->assertJsonPath('data.kind', 'text')->assertJsonPath('data.bytes', 12);
        $row = DB::table('attachments')->first();
        $this->assertSame('task', $row->attachable_type);
        $this->assertSame($t->id, $row->attachable_id);
        $this->assertSame($t->project_id, $row->project_id);
        $this->assertNotSame('Spec v2.txt', $row->stored_name);
        $this->assertSame(64, strlen($row->sha256));
        Storage::disk('local')->assertExists("attachments/task/{$t->id}/{$row->stored_name}");

        $this->getJson("/api/v1/tasks/{$t->id}/attachments")->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.name', 'Spec v2.txt');
        $this->assertArrayNotHasKey('stored_name', $this->getJson("/api/v1/tasks/{$t->id}/attachments")->json('data.0'));
    }

    public function test_meetings_take_attachments_too(): void
    {
        $this->as('manager');
        $m = $this->meeting();
        $this->upload('meetings', $m->id, $this->text('agenda.md', '# Agenda'))->assertCreated();
        $this->getJson("/api/v1/meetings/{$m->id}/attachments")->assertOk()->assertJsonPath('data.0.name', 'agenda.md');
        $this->assertSame('meeting', DB::table('attachments')->value('attachable_type'));
    }

    public function test_viewers_and_guests_cannot_add_or_remove_but_signed_in_users_can_list_and_download(): void
    {
        $t = $this->task();
        $id = $this->upload('tasks', $t->id, $this->text())->json('data.id');

        $this->as('viewer');
        $this->upload('tasks', $t->id, $this->text('b.txt'))->assertStatus(403);
        $this->deleteJson("/api/v1/attachments/$id")->assertStatus(403);
        $this->getJson("/api/v1/tasks/{$t->id}/attachments")->assertOk();
        $this->get("/api/v1/attachments/$id/download")->assertOk();

        $this->app['auth']->forgetGuards();
        $this->getJson("/api/v1/tasks/{$t->id}/attachments")->assertStatus(401);
    }

    public function test_downloads_are_always_forced_attachments_with_no_sniffing_and_a_sandbox(): void
    {
        $t = $this->task();
        $id = $this->upload('tasks', $t->id, $this->text('page.txt', '<script>alert(1)</script>'))->json('data.id');
        $res = $this->get("/api/v1/attachments/$id/download")->assertOk();
        $this->assertStringContainsString('attachment', (string) $res->headers->get('Content-Disposition'));
        $this->assertStringContainsString('page.txt', (string) $res->headers->get('Content-Disposition'));
        $this->assertSame('application/octet-stream', $res->headers->get('Content-Type'));
        $this->assertSame('nosniff', $res->headers->get('X-Content-Type-Options'));
        $this->assertStringContainsString('sandbox', (string) $res->headers->get('Content-Security-Policy'));
        $this->assertSame('<script>alert(1)</script>', $res->streamedContent());
    }

    public function test_dangerous_or_unknown_types_are_refused_whatever_the_client_claims(): void
    {
        $t = $this->task();
        foreach (['a.html', 'b.svg', 'c.js', 'd.exe', 'e.zip', 'f.php', 'g.bat', 'noextension'] as $name) {
            $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent($name, 'x'))->assertStatus(422)->assertJsonPath('error.code', 'type_not_allowed');
        }
        $this->assertSame(0, DB::table('attachments')->count());
    }

    public function test_content_must_match_the_extension(): void
    {
        $t = $this->task();
        $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent('bin.txt', "abc\0def"))->assertStatus(422)->assertJsonPath('error.code', 'content_mismatch');
        $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent('latin.txt', "caf\xE9 \xFF\xFE"))->assertStatus(422)->assertJsonPath('error.code', 'content_mismatch');
        $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent('fake.png', 'this is text, not a PNG'))->assertStatus(422)->assertJsonPath('error.code', 'content_mismatch');
        $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent('fake.pdf', 'not a pdf'))->assertStatus(422)->assertJsonPath('error.code', 'content_mismatch');
        $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent('html-as.png', '<html><script>x</script></html>'))->assertStatus(422);
        $this->assertSame(0, DB::table('attachments')->count());
    }

    public function test_real_images_and_pdfs_are_accepted_with_the_sniffed_kind(): void
    {
        $t = $this->task();
        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==');
        $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent('shot.png', $png))->assertCreated()->assertJsonPath('data.kind', 'image');
        $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent('spec.pdf', "%PDF-1.4\n%fake body\n"))->assertCreated()->assertJsonPath('data.kind', 'pdf');
        $this->assertSame(['image/png', 'application/pdf'], DB::table('attachments')->orderBy('created_at')->pluck('mime')->all());
    }

    public function test_size_and_count_limits(): void
    {
        $t = $this->task();
        $this->upload('tasks', $t->id, UploadedFile::fake()->create('big.txt', 10241))->assertStatus(422)->assertJsonPath('error.code', 'too_large');
        for ($i = 0; $i < 10; $i++) {
            $this->upload('tasks', $t->id, $this->text("f$i.txt"))->assertCreated();
        }
        $this->upload('tasks', $t->id, $this->text('one-too-many.txt'))->assertStatus(422)->assertJsonPath('error.code', 'too_many');
        $this->assertSame(10, DB::table('attachments')->count());
    }

    public function test_names_are_sanitised_for_display_and_never_decide_where_the_file_goes(): void
    {
        $t = $this->task();
        $this->upload('tasks', $t->id, $this->text("..\\..\\etc\\pass\x07wd.txt"))->assertCreated();
        $this->upload('tasks', $t->id, $this->text('../../../evil.txt'))->assertCreated();
        $names = DB::table('attachments')->orderBy('created_at')->pluck('original_name')->all();
        $this->assertSame(['passwd.txt', 'evil.txt'], $names);
        foreach (DB::table('attachments')->pluck('stored_name') as $s) {
            $this->assertMatchesRegularExpression('/^[0-9a-f-]{36}\.txt$/', $s);
        }
    }

    public function test_a_very_long_name_is_shortened_but_keeps_its_extension_so_a_valid_pdf_is_not_refused(): void
    {
        $t = $this->task();
        $res = $this->upload('tasks', $t->id, UploadedFile::fake()->createWithContent(str_repeat('a', 150).'.pdf', "%PDF-1.4\n%x\n"))->assertCreated();
        $name = $res->json('data.name');
        $this->assertSame(120, mb_strlen($name));
        $this->assertStringEndsWith('.pdf', $name);
        $this->assertSame('pdf', $res->json('data.kind'));
    }

    public function test_invisible_and_direction_changing_characters_are_removed_from_display_names(): void
    {
        $t = $this->task();
        $this->upload('tasks', $t->id, $this->text("x\u{202E}gnp\u{200B}.txt"))->assertCreated()->assertJsonPath('data.name', 'xgnp.txt');
        $this->upload('tasks', $t->id, $this->text("c1\u{0085}ctl\u{FEFF}.txt"))->assertCreated()->assertJsonPath('data.name', 'c1ctl.txt');
    }

    public function test_nothing_can_be_added_to_a_finished_task_or_a_closed_meeting(): void
    {
        $done = $this->task('done');
        $this->upload('tasks', $done->id, $this->text())->assertStatus(409)->assertJsonPath('error.code', 'closed');
        $this->as('manager');
        $this->upload('tasks', $this->task('cancelled')->id, $this->text())->assertStatus(409);
        $this->as('manager');
        $this->upload('meetings', $this->meeting('cancelled')->id, $this->text())->assertStatus(409);
        $this->upload('meetings', $this->meeting('completed')->id, $this->text())->assertStatus(409);
    }

    public function test_removing_deletes_the_file_and_both_actions_are_audited_without_content(): void
    {
        $t = $this->task();
        $id = $this->upload('tasks', $t->id, $this->text('secret-plan.txt', 'TOP SECRET CONTENT'))->json('data.id');
        $stored = DB::table('attachments')->value('stored_name');

        $this->deleteJson("/api/v1/attachments/$id")->assertNoContent();
        Storage::disk('local')->assertMissing("attachments/task/{$t->id}/$stored");
        $this->assertSame(0, DB::table('attachments')->count());

        $actions = DB::table('audit_logs')->whereIn('action', ['attachment.add', 'attachment.remove'])->pluck('action')->sort()->values()->all();
        $this->assertSame(['attachment.add', 'attachment.remove'], $actions);
        $all = DB::table('audit_logs')->whereIn('action', ['attachment.add', 'attachment.remove'])->pluck('meta')->implode(' ');
        $this->assertStringContainsString('secret-plan.txt', $all);
        $this->assertStringNotContainsString('TOP SECRET CONTENT', $all);
    }

    public function test_unknown_or_malformed_ids_are_404(): void
    {
        $this->as('manager');
        $this->getJson('/api/v1/tasks/'.'00000000-0000-0000-0000-000000000000/attachments')->assertStatus(404);
        $this->get('/api/v1/attachments/not-a-uuid/download')->assertStatus(404);
        $this->get('/api/v1/attachments/00000000-0000-0000-0000-000000000000/download')->assertStatus(404);
    }

    public function test_a_row_whose_file_has_gone_missing_is_a_clear_404_not_a_500(): void
    {
        $t = $this->task();
        $id = $this->upload('tasks', $t->id, $this->text())->json('data.id');
        Storage::disk('local')->deleteDirectory("attachments/task/{$t->id}");
        $this->get("/api/v1/attachments/$id/download")->assertStatus(404)->assertJsonPath('error.code', 'file_missing');
    }
}

