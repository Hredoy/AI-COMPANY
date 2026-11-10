<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\EmployeePrompt;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class HardeningTest extends TestCase
{
    use RefreshDatabase;

    private function employeeWithPrompt(): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => 'BE-001', 'name' => 'Ada', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        EmployeePrompt::create(['employee_id' => $e->id, 'version' => 1, 'status' => 'approved', 'prompt' => 'SECRET SYSTEM PROMPT']);

        return $e;
    }

    public function test_the_system_prompt_is_for_managers_and_above_only(): void
    {
        $e = $this->employeeWithPrompt();

        foreach (['viewer'] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]), 'sanctum');
            $r = $this->getJson("/api/v1/employees/{$e->id}")->assertOk();
            $this->assertNull($r->json('data.active_prompt'));
            $this->assertStringNotContainsString('SECRET SYSTEM PROMPT', $r->getContent());
            $this->assertSame('Ada', $r->json('data.name'), 'the rest of the profile still shows');
        }
        foreach (['manager', 'admin', 'ceo'] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]), 'sanctum');
            $this->getJson("/api/v1/employees/{$e->id}")->assertOk()->assertJsonPath('data.active_prompt.prompt', 'SECRET SYSTEM PROMPT');
        }
    }

    public function test_the_probe_route_exists_outside_production_and_not_in_production(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'manager']), 'sanctum');
        $this->postJson('/api/v1/_probe/write')->assertOk();

        $routes = file_get_contents(base_path('routes/api.php'));
        $this->assertMatchesRegularExpression('/isProduction\(\)[^\n]*\n[^\n]*_probe\/write|if \(! app\(\)->isProduction\(\)\)/', $routes);
    }
}
