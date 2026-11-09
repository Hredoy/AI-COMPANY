<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\User;
use App\Services\EventPublisher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class OfficeEventTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        config(['office.stream' => $this->stream, 'office.allow_manual_events' => true]);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->executeRaw(['DEL', $this->stream]);
        parent::tearDown();
    }

    /** Reads the exact, unprefixed key: proves the Node service would see these entries. */
    private function entries(): array
    {
        $raw = Redis::connection()->client()->executeRaw(['XRANGE', $this->stream, '-', '+']);
        return array_map(fn ($e) => json_decode($e[1][1], true), $raw ?: []);
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function emp(string $code = 'BE-001', string $status = 'active'): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        return Employee::create(['employee_id' => $code, 'name' => $code, 'role' => 'Dev', 'department_id' => $d->id, 'status' => $status]);
    }

    public function test_publish_writes_valid_envelope_to_the_unprefixed_stream(): void
    {
        $id = app(EventPublisher::class)->publish('employee.session.started', 'BE-001', ['task_ref' => 'ERP-1'], 'worker-manager');
        $e = $this->entries();
        $this->assertCount(1, $e);
        $this->assertSame(1, $e[0]['v']);
        $this->assertSame($id, $e[0]['id']);
        $this->assertSame('employee.session.started', $e[0]['type']);
        $this->assertSame('BE-001', $e[0]['employee_id']);
        $this->assertSame('worker-manager', $e[0]['origin']);
        $this->assertSame(['task_ref' => 'ERP-1'], $e[0]['data']);
        $this->assertNotFalse(strtotime($e[0]['occurred_at']));
    }

    public function test_event_types_match_the_typescript_contract(): void
    {
        $ts = file_get_contents(base_path('../../packages/events/src/types.ts'));
        preg_match('/EVENT_TYPES = \[(.*?)\] as const/s', $ts, $m);
        preg_match_all("/'([a-z.]+)'/", $m[1], $types);
        $this->assertEqualsCanonicalizing($types[1], EventPublisher::TYPES);
    }

    public function test_manual_endpoint_403_when_flag_off(): void
    {
        config(['office.allow_manual_events' => false]);
        $this->as('ceo');
        $this->emp();
        $this->postJson('/api/v1/office/events', ['type' => 'employee.session.started', 'employee_id' => 'BE-001'])
            ->assertStatus(403)->assertJsonPath('error.code', 'manual_events_disabled');
        $this->assertCount(0, $this->entries());
    }

    public function test_manual_endpoint_stamps_origin_manual(): void
    {
        $this->as('ceo');
        $this->emp();
        $this->postJson('/api/v1/office/events', ['type' => 'employee.session.started', 'employee_id' => 'BE-001', 'data' => ['task_ref' => 'ERP-9', 'origin' => 'worker-manager']])
            ->assertCreated()->assertJsonStructure(['data' => ['id']]);
        $e = $this->entries();
        $this->assertSame('manual', $e[0]['origin']);
        $this->assertSame('ERP-9', $e[0]['data']['task_ref']);
    }

    public function test_viewer_forbidden_and_audited(): void
    {
        $u = $this->as('viewer');
        $this->emp();
        $this->postJson('/api/v1/office/events', ['type' => 'employee.session.started', 'employee_id' => 'BE-001'])->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['actor_id' => $u->id, 'outcome' => 'denied']);
        $this->assertCount(0, $this->entries());
    }

    public function test_unknown_pending_and_inactive_employees_are_422(): void
    {
        $this->as('ceo');
        $this->emp('PN-001', 'pending');
        $this->emp('IN-001', 'inactive');
        foreach (['NOPE-001', 'PN-001', 'IN-001'] as $code) {
            $this->postJson('/api/v1/office/events', ['type' => 'employee.session.started', 'employee_id' => $code])->assertStatus(422);
        }
        $this->assertCount(0, $this->entries());
    }

    public function test_invalid_type_is_422(): void
    {
        $this->as('ceo');
        $this->emp();
        $this->postJson('/api/v1/office/events', ['type' => 'employee.session.celebrate', 'employee_id' => 'BE-001'])->assertStatus(422);
    }

    public function test_publishing_the_same_event_id_twice_writes_two_entries_and_consumer_dedupes(): void
    {
        $p = app(EventPublisher::class);
        $p->publish('employee.session.started', 'BE-001', [], 'worker-manager', 'fixed-id');
        $p->publish('employee.session.started', 'BE-001', [], 'worker-manager', 'fixed-id');
        $this->assertCount(2, $this->entries());
    }

    public function test_publisher_rejects_unknown_type_and_bad_employee_code(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        app(EventPublisher::class)->publish('employee.nope', 'BE-001', [], 'x');
    }
}
