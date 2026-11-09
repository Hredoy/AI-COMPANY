<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\MemoryRecord;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DemoSeedTest extends TestCase
{
    use RefreshDatabase;

    private function staff(): void
    {
        $eng = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $qa = Department::firstOrCreate(['key' => 'qa'], ['name' => 'QA']);
        foreach (['BE-001', 'FE-001', 'APP-001'] as $c) {
            Employee::create(['employee_id' => $c, 'name' => $c, 'role' => 'Dev', 'department_id' => $eng->id, 'status' => 'active']);
        }
        Employee::create(['employee_id' => 'QA-001', 'name' => 'QA-001', 'role' => 'SQA', 'department_id' => $qa->id, 'status' => 'active']);
    }

    public function test_demo_seed_creates_three_isolated_projects_with_repositories_and_members(): void
    {
        $this->staff();
        $this->artisan('demo:seed', ['path' => 'E:/AI-COMPANY/.demo'])->assertSuccessful();
        $this->assertSame(['DERP', 'DHRM', 'DMOB'], Project::orderBy('key')->pluck('key')->all());
        $this->assertSame('E:/AI-COMPANY/.demo/erp', ProjectRepository::where('full_name', 'demo/erp')->value('local_path'));
        $member = fn (string $key, string $code) => ProjectMember::where('project_id', Project::where('key', $key)->value('id'))
            ->where('employee_id', Employee::where('employee_id', $code)->value('id'))->exists();
        $this->assertTrue($member('DERP', 'BE-001'));
        $this->assertTrue($member('DERP', 'QA-001'));
        $this->assertTrue($member('DHRM', 'FE-001'));
        $this->assertFalse($member('DHRM', 'BE-001'), 'projects stay isolated');
        $this->assertTrue($member('DMOB', 'APP-001'));
    }

    public function test_demo_seed_is_idempotent_and_never_touches_other_projects(): void
    {
        $this->staff();
        $mine = Project::create(['key' => 'REAL', 'name' => 'My real project']);
        $this->artisan('demo:seed', ['path' => 'E:/x'])->assertSuccessful();
        $this->artisan('demo:seed', ['path' => 'E:/x'])->assertSuccessful();
        $this->assertDatabaseCount('projects', 4);
        $this->assertDatabaseCount('project_repositories', 3);
        $this->assertSame('My real project', $mine->fresh()->name);
    }

    public function test_demo_seed_adds_memory_notes_once_and_survives_an_unwritable_vault(): void
    {
        $this->staff();
        $root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-demo-'.uniqid();
        config(['memory.vault_path' => $root]);
        $this->artisan('demo:seed', ['path' => 'E:/x'])->assertSuccessful();
        $this->artisan('demo:seed', ['path' => 'E:/x'])->assertSuccessful();
        $this->assertSame(3, MemoryRecord::count());
        $this->assertSame('proposed', MemoryRecord::where('dedupe_key', 'demo:lesson')->value('status'));
        $this->assertSame('approved', MemoryRecord::where('dedupe_key', 'demo:decision')->value('status'));
        $this->assertSame('unreviewed', MemoryRecord::where('dedupe_key', 'demo:outcome')->value('status'));

        $file = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-demo-file-'.uniqid();
        file_put_contents($file, 'x');
        config(['memory.vault_path' => $file]);
        MemoryRecord::query()->delete();
        $this->artisan('demo:seed', ['path' => 'E:/x'])->assertSuccessful();
        @unlink($file);
        $this->rmTree($root);
    }

    private function rmTree(string $d): void
    {
        if (is_file($d)) {
            @unlink($d);
        } elseif (is_dir($d)) {
            foreach (array_diff(scandir($d), ['.', '..']) as $f) {
                $this->rmTree("$d/$f");
            }
            @rmdir($d);
        }
    }

    public function test_demo_seed_fails_clearly_without_the_workforce_and_refuses_production(): void
    {
        $this->artisan('demo:seed', ['path' => 'E:/x'])->assertFailed(); // no employees seeded
        $this->assertDatabaseCount('projects', 0);
        $this->staff();
        $this->app['env'] = 'production';
        $this->artisan('demo:seed', ['path' => 'E:/x'])->assertFailed();
        $this->assertDatabaseCount('projects', 0);
    }
}
