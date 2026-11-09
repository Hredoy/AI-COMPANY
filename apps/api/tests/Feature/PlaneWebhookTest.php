<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\Task;
use App\Models\User;
use App\Services\Plane\FakePlaneClient;
use App\Services\Plane\HttpPlaneClient;
use App\Services\Plane\NullPlaneClient;
use App\Services\Plane\PlaneClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class PlaneWebhookTest extends TestCase
{
    use RefreshDatabase;

    private const SECRET = 'plane_wh_testsecret';

    private FakePlaneClient $plane;

    protected function setUp(): void
    {
        parent::setUp();
        $this->plane = new FakePlaneClient();
        $this->app->instance(PlaneClient::class, $this->plane);
        config([
            'plane.webhook_secret' => self::SECRET,
            'plane.project_map' => ['plane-proj-1' => 'ERP'],
            'plane.state_map' => ['assigned' => 'state-todo', 'running' => 'state-doing'],
        ]);
        Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
    }

    private function item(array $over = []): array
    {
        return array_merge([
            'id' => 'wi-100', 'name' => 'Login is broken', 'description_html' => '<p>Users <b>cannot</b> log in</p>', 'priority' => 'high',
            'project' => 'plane-proj-1', 'state' => 'state-backlog', 'sequence_id' => 7,
        ], $over);
    }

    private function payload(string $event, array $data, string $delivery = 'del-1', string $entity = 'issue', ?string $entityId = null): string
    {
        return json_encode(['version' => 'v2', 'delivery_id' => $delivery, 'event_id' => 'ev-'.$delivery, 'entity_id' => $entityId ?? $data['id'] ?? 'wi-100', 'entity_type' => $entity, 'event' => $event, 'webhook_id' => 'wh-1', 'workspace_id' => 'ws-1', 'data' => $data, 'previous_attributes' => []]);
    }

    private function send(string $body, ?string $sig = null, array $headers = [])
    {
        $sig ??= hash_hmac('sha256', $body, self::SECRET);

        return $this->call('POST', '/api/v1/integrations/plane/webhook', [], [], [], array_merge([
            'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_PLANE_SIGNATURE' => $sig,
        ], $headers), $body);
    }

    public function test_valid_signature_creates_task_with_origin_plane(): void
    {
        $this->send($this->payload('workitem.created', $this->item()))->assertOk()->assertJsonPath('status', 'processed');
        $t = Task::firstOrFail();
        $this->assertSame('plane', $t->origin);
        $this->assertSame('wi-100', $t->plane_id);
        $this->assertSame('Login is broken', $t->title);
        $this->assertSame('created', $t->status);
        $this->assertSame(2, (int) $t->priority); // high
        $this->assertSame('Users cannot log in', $t->description); // html stripped
        $this->assertSame('state-backlog', $t->plane_state);
        $this->assertSame(Project::where('key', 'ERP')->value('id'), $t->project_id);
        $this->assertDatabaseHas('plane_webhook_events', ['delivery_id' => 'del-1', 'status' => 'processed']);
        $this->assertSame('system', \DB::table('task_events')->where('task_id', $t->id)->value('actor_type'));
    }

    public function test_bad_or_missing_signature_401_and_nothing_stored(): void
    {
        $body = $this->payload('workitem.created', $this->item());
        $this->send($body, 'deadbeef')->assertStatus(401);
        $this->send($body, '')->assertStatus(401);
        $this->call('POST', '/api/v1/integrations/plane/webhook', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'], $body)->assertStatus(401);
        $this->assertDatabaseCount('tasks', 0);
        $this->assertDatabaseCount('plane_webhook_events', 0);
    }

    public function test_signature_is_over_the_raw_body(): void
    {
        $body = $this->payload('workitem.created', $this->item());
        $sig = hash_hmac('sha256', $body, self::SECRET);
        $reformatted = json_encode(json_decode($body, true), JSON_PRETTY_PRINT); // same JSON, different bytes
        $this->send($reformatted, $sig)->assertStatus(401);
        $this->assertDatabaseCount('tasks', 0);
        $this->send($body, $sig)->assertOk();
    }

    public function test_empty_webhook_secret_refuses_all(): void
    {
        config(['plane.webhook_secret' => '']);
        $body = $this->payload('workitem.created', $this->item());
        $this->send($body, hash_hmac('sha256', $body, ''))->assertStatus(401);
        $this->assertDatabaseCount('tasks', 0);
    }

    public function test_duplicate_delivery_is_ignored(): void
    {
        $body = $this->payload('workitem.created', $this->item());
        $this->send($body)->assertOk()->assertJsonPath('status', 'processed');
        $this->send($body)->assertOk()->assertJsonPath('status', 'duplicate');
        $this->assertDatabaseCount('tasks', 1);
        $this->assertDatabaseCount('plane_webhook_events', 1);
    }

    public function test_created_event_for_an_existing_work_item_updates_instead_of_duplicating(): void
    {
        $this->send($this->payload('workitem.created', $this->item(), 'd1'))->assertOk();
        $this->send($this->payload('workitem.created', $this->item(['name' => 'Renamed']), 'd2'))->assertOk();
        $this->assertDatabaseCount('tasks', 1);
        $this->assertSame('Renamed', Task::first()->title);
    }

    public function test_update_changes_title_description_priority_but_never_status_or_assignee(): void
    {
        $this->send($this->payload('workitem.created', $this->item(), 'd1'))->assertOk();
        $task = Task::first();
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => 'BE-001', 'name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::create(['project_id' => $task->project_id, 'employee_id' => $e->id]);
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');
        $this->postJson("/api/v1/tasks/{$task->id}/assign", ['employee_id' => 'BE-001'])->assertOk();
        Task::whereKey($task->id)->update(['status' => 'running']);

        $this->send($this->payload('workitem.updated', $this->item(['name' => 'Login still broken', 'description_html' => '<p>New</p>', 'priority' => 'urgent', 'state' => 'state-done']), 'd2'))->assertOk();
        $t = Task::find($task->id);
        $this->assertSame('Login still broken', $t->title);
        $this->assertSame('New', $t->description);
        $this->assertSame(1, (int) $t->priority);
        $this->assertSame('state-done', $t->plane_state);
        $this->assertSame('running', $t->status, 'Plane never moves a task');
        $this->assertSame($e->id, $t->assignee_employee_id, 'Plane never changes the assignee');
    }

    public function test_delete_event_cancels_unstarted_task_and_leaves_running_task_alone(): void
    {
        $this->send($this->payload('workitem.created', $this->item(['id' => 'wi-1']), 'd1'))->assertOk();
        $this->send($this->payload('workitem.created', $this->item(['id' => 'wi-2']), 'd2'))->assertOk();
        Task::where('plane_id', 'wi-2')->update(['status' => 'running']);
        // Plane sends data = {} on delete events: the work item is identified by entity_id alone.
        $this->send($this->payload('workitem.deleted', [], 'd3', 'issue', 'wi-1'))->assertOk()->assertJsonPath('status', 'processed');
        $this->send($this->payload('workitem.archived', [], 'd4', 'issue', 'wi-2'))->assertOk()->assertJsonPath('status', 'processed');
        $this->send($this->payload('workitem.deleted', [], 'd5', 'issue', 'wi-unknown'))->assertOk()->assertJsonPath('status', 'ignored');
        $this->assertSame('cancelled', Task::where('plane_id', 'wi-1')->value('status'));
        $this->assertSame('running', Task::where('plane_id', 'wi-2')->value('status'));
        $this->assertDatabaseHas('task_events', ['type' => 'plane_removed_ignored']);
    }

    public function test_unmapped_plane_project_is_202_and_stored_unmapped(): void
    {
        $this->send($this->payload('workitem.created', $this->item(['project' => 'someone-elses-project'])))->assertStatus(202)->assertJsonPath('status', 'unmapped');
        $this->assertDatabaseCount('tasks', 0);
        $this->assertDatabaseHas('plane_webhook_events', ['delivery_id' => 'del-1', 'status' => 'unmapped']);
    }

    public function test_non_work_item_events_and_bad_json_are_handled_without_creating_tasks(): void
    {
        $this->send($this->payload('workitem.comment.created', ['id' => 'c1'], 'd1', 'issue_comment'))->assertOk()->assertJsonPath('status', 'ignored');
        $bad = '{not json';
        $this->send($bad)->assertStatus(400);
        $this->assertDatabaseCount('tasks', 0);
    }

    public function test_transition_pushes_state_to_plane_best_effort_and_plane_failure_does_not_block(): void
    {
        $this->send($this->payload('workitem.created', $this->item(), 'd1'))->assertOk();
        $task = Task::first();
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => 'BE-001', 'name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::create(['project_id' => $task->project_id, 'employee_id' => $e->id]);
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');

        $this->postJson("/api/v1/tasks/{$task->id}/assign", ['employee_id' => 'BE-001'])->assertOk();
        $this->assertSame([['updateState', 'plane-proj-1', 'wi-100', 'state-todo']], $this->plane->calls);

        $this->plane->failWith = new \RuntimeException('plane is down');
        $other = Task::create(['project_id' => $task->project_id, 'plane_id' => 'wi-200', 'origin' => 'plane', 'title' => 'Other', 'task_class' => 'coding', 'status' => 'created', 'priority' => 3]);
        $this->postJson("/api/v1/tasks/{$other->id}/assign", ['employee_id' => 'BE-001'])->assertOk()->assertJsonPath('data.status', 'assigned');
        $this->assertSame('assigned', Task::find($other->id)->status);

        // tasks that did not come from Plane, and statuses without a mapping, never call Plane
        $this->plane->failWith = null;
        $this->plane->calls = [];
        $native = $this->postJson("/api/v1/projects/{$task->project_id}/tasks", ['title' => 'Native'])->json('data.id');
        $this->postJson("/api/v1/tasks/$native/assign", ['employee_id' => 'BE-001'])->assertOk();
        $this->assertSame([], $this->plane->calls);
    }

    public function test_plane_client_is_a_noop_unless_configured_and_http_when_configured(): void
    {
        $this->app->forgetInstance(PlaneClient::class);
        config(['plane.base_url' => '', 'plane.api_key' => '']);
        $this->assertInstanceOf(NullPlaneClient::class, app(PlaneClient::class));
        config(['plane.base_url' => 'https://plane.example.com', 'plane.api_key' => 'k', 'plane.workspace_slug' => 'acme']);
        $this->assertInstanceOf(HttpPlaneClient::class, app(PlaneClient::class));
    }

    public function test_http_client_sends_the_api_key_header_to_the_work_item_and_throws_on_errors(): void
    {
        Http::fake(['plane.example.com/*' => Http::sequence()->push([], 200)->push([], 500)]);
        $c = new HttpPlaneClient('https://plane.example.com/', 'acme', 'secret-key');
        $c->updateState('proj-1', 'wi-9', 'state-x');
        Http::assertSent(fn ($r) => $r->method() === 'PATCH'
            && $r->url() === 'https://plane.example.com/api/v1/workspaces/acme/projects/proj-1/work-items/wi-9/'
            && $r->hasHeader('X-API-Key', 'secret-key') && $r->data() === ['state' => 'state-x']);
        $this->expectException(RequestException::class);
        $c->addComment('proj-1', 'wi-9', 'hello');
    }
}
