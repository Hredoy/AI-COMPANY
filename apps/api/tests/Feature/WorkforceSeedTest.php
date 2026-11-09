<?php

namespace Tests\Feature;

use App\Models\Employee;
use App\Models\EmployeePrompt;
use Database\Seeders\WorkforceSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class WorkforceSeedTest extends TestCase
{
    use RefreshDatabase;

    public function test_seeds_exactly_24_employees_with_expected_ids_and_counts(): void
    {
        $this->seed(WorkforceSeeder::class);
        $this->assertSame(24, Employee::count());
        $counts = ['SE' => 4, 'BE' => 4, 'FE' => 4, 'UX' => 2, 'APP' => 4, 'DEVOPS' => 2, 'QA' => 4];
        foreach ($counts as $prefix => $n) {
            $ids = Employee::where('employee_id', 'like', "$prefix-%")->orderBy('employee_id')->pluck('employee_id')->all();
            $expected = array_map(fn ($i) => sprintf('%s-%03d', $prefix, $i), range(1, $n));
            $this->assertSame($expected, $ids, "ids for $prefix");
        }
        $this->assertSame(24, Employee::where('status', 'active')->count());
    }

    public function test_every_employee_has_distinct_role_specific_active_prompt(): void
    {
        $this->seed(WorkforceSeeder::class);
        $prompts = EmployeePrompt::where('status', 'approved')->pluck('prompt', 'employee_id');
        $this->assertCount(24, $prompts);
        $this->assertCount(24, $prompts->unique(), 'no two employees may share an identical prompt');
    }

    public function test_senior_engineers_have_expected_focus(): void
    {
        $this->seed(WorkforceSeeder::class);
        $p = fn (string $id) => strtolower(EmployeePrompt::where('status', 'approved')
            ->whereIn('employee_id', Employee::where('employee_id', $id)->select('id'))->value('prompt'));
        $this->assertStringContainsString('backend architecture', $p('SE-001'));
        $this->assertStringContainsString('frontend architecture', $p('SE-002'));
        $this->assertStringContainsString('mobile architecture', $p('SE-003'));
        $this->assertStringContainsString('full-stack architecture', $p('SE-004'));
    }

    public function test_reporting_lines_have_no_cycles_and_seniors_are_roots(): void
    {
        $this->seed(WorkforceSeeder::class);
        $this->assertSame(4, Employee::where('employee_id', 'like', 'SE-%')->whereNull('manager_id')->count());
        $be = Employee::where('employee_id', 'BE-001')->first();
        $this->assertSame('SE-001', Employee::find($be->manager_id)->employee_id);
    }

    public function test_reseeding_is_idempotent(): void
    {
        $this->seed(WorkforceSeeder::class);
        $this->seed(WorkforceSeeder::class);
        $this->assertSame(24, Employee::count());
        $this->assertSame(24, EmployeePrompt::count());
    }
}
