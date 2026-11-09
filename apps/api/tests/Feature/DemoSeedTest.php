<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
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
