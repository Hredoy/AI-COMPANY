<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\User;
use Database\Seeders\OfficeSeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class OfficeTest extends TestCase
{
    use RefreshDatabase;

    private function login(string $role = 'viewer'): void
    {
        $this->actingAs(User::factory()->create(['role' => $role]), 'sanctum');
    }

    public function test_layout_requires_auth(): void
    {
        $this->getJson('/api/v1/office/layout')->assertStatus(401);
        $this->getJson('/api/v1/office/roster')->assertStatus(401);
    }

    public function test_layout_returns_rooms_and_workstations(): void
    {
        $this->seed(OfficeSeeder::class);
        $this->login();
        $r = $this->getJson('/api/v1/office/layout')->assertOk();
        $keys = collect($r->json('data.rooms'))->pluck('key');
        foreach (['engineering', 'design', 'devops', 'qa', 'conference', 'ceo', 'server'] as $k) {
            $this->assertTrue($keys->contains($k), "missing room $k");
        }
        $eng = collect($r->json('data.rooms'))->firstWhere('key', 'engineering');
        $this->assertCount(16, $eng['workstations']);
        $this->assertSame('engineering', $eng['department_key']);
    }

    public function test_every_workstation_is_inside_its_room_bounds(): void
    {
        $this->seed(OfficeSeeder::class);
        $this->login();
        foreach ($this->getJson('/api/v1/office/layout')->json('data.rooms') as $room) {
            $b = $room['bounds'];
            foreach ($room['workstations'] as $w) {
                $this->assertGreaterThan($b['x0'], $w['position']['x'], $room['key']);
                $this->assertLessThan($b['x1'], $w['position']['x'], $room['key']);
                $this->assertGreaterThan($b['z0'], $w['position']['z'], $room['key']);
                $this->assertLessThan($b['z1'], $w['position']['z'], $room['key']);
            }
        }
    }

    public function test_roster_has_24_with_avatar_and_desk(): void
    {
        $this->seed(OfficeSeeder::class);
        $this->login();
        $data = $this->getJson('/api/v1/office/roster')->assertOk()->json('data');
        $this->assertCount(24, $data);
        foreach ($data as $e) {
            $this->assertNotEmpty($e['avatar']['skin'] ?? null, $e['employee_id']);
            $this->assertNotNull($e['workstation'], $e['employee_id'].' has no desk');
        }
    }

    public function test_roster_status_is_never_working_or_completed(): void
    {
        $this->seed(OfficeSeeder::class);
        $this->login();
        $statuses = collect($this->getJson('/api/v1/office/roster')->json('data'))->pluck('status')->unique()->all();
        $this->assertSame(['simulated'], $statuses);
    }

    public function test_roster_excludes_pending_and_inactive_employees(): void
    {
        $this->seed(OfficeSeeder::class);
        $d = Department::first();
        Employee::create(['employee_id' => 'ZZ-001', 'name' => 'x', 'role' => 'r', 'department_id' => $d->id, 'status' => 'pending']);
        Employee::create(['employee_id' => 'ZZ-002', 'name' => 'x', 'role' => 'r', 'department_id' => $d->id, 'status' => 'inactive']);
        $this->login();
        $ids = collect($this->getJson('/api/v1/office/roster')->json('data'))->pluck('employee_id');
        $this->assertFalse($ids->contains('ZZ-001'));
        $this->assertFalse($ids->contains('ZZ-002'));
    }

    public function test_two_workstations_for_one_employee_rejected(): void
    {
        $this->seed(OfficeSeeder::class);
        $emp = DB::table('office_workstations')->whereNotNull('employee_id')->value('employee_id');
        $other = DB::table('office_workstations')->whereNull('employee_id')->first()
            ?? DB::table('office_workstations')->where('employee_id', '!=', $emp)->first();
        $this->expectException(QueryException::class);
        DB::table('office_workstations')->where('id', $other->id)->update(['employee_id' => $emp]);
    }

    public function test_seeding_twice_is_idempotent_and_avatars_are_deterministic(): void
    {
        $this->seed(OfficeSeeder::class);
        $before = DB::table('employee_avatars')->orderBy('employee_id')->pluck('params', 'employee_id')->all();
        $this->seed(OfficeSeeder::class);
        $this->assertSame(24, DB::table('employee_avatars')->count());
        $this->assertSame($before, DB::table('employee_avatars')->orderBy('employee_id')->pluck('params', 'employee_id')->all());
        $this->assertSame(24, DB::table('office_workstations')->whereNotNull('employee_id')->count());
    }
}
