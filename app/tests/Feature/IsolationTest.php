<?php

namespace Tests\Feature;

use App\Models\Task;
use App\Services\Tenant;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class IsolationTest extends TestCase
{
    use RefreshDatabase;

    private function task(int $workspace, string $title): Task
    {
        return Task::create(['workspace_id' => $workspace, 'title' => $title, 'request' => $title]);
    }

    public function test_the_database_role_cannot_bypass_row_level_security(): void
    {
        $role = DB::selectOne('select rolsuper, rolbypassrls from pg_roles where rolname = current_user');
        $this->assertFalse($role->rolsuper);
        $this->assertFalse($role->rolbypassrls);
    }

    public function test_every_table_with_a_workspace_id_except_users_forces_rls(): void
    {
        $open = DB::select("select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid
            where c.relkind = 'r' and a.attname = 'workspace_id' and c.relnamespace = 'public'::regnamespace
            and not (c.relrowsecurity and c.relforcerowsecurity)");
        $this->assertSame(['users'], array_column($open, 'relname'));
    }

    public function test_one_workspace_cannot_read_change_or_write_into_another(): void
    {
        $a = $this->owner('a@company.test')->workspace_id;
        $b = $this->owner('b@company.test')->workspace_id;
        $secret = Tenant::run($a, fn () => $this->task($a, 'secret of A'));

        Tenant::set($b);
        $this->assertSame(0, Task::count());
        $this->assertSame(0, Task::whereKey($secret->id)->update(['title' => 'changed']));
        $this->assertSame(0, DB::table('tasks')->delete());
        Tenant::set(null);
        $this->assertSame(0, Task::count());

        Tenant::set($b);
        $this->expectException(QueryException::class);
        // in a savepoint, so the refused insert does not abort the test's transaction
        DB::transaction(fn () => $this->task($a, 'planted'));
    }

    public function test_api_shows_only_the_callers_workspace(): void
    {
        $a = $this->owner('a@company.test');
        $b = $this->owner('b@company.test');
        $task = Tenant::run($a->workspace_id, fn () => $this->task($a->workspace_id, 'secret of A'));

        $this->actingAs($b)->getJson('/api/state')->assertOk()->assertJsonCount(0, 'tasks');
        $this->actingAs($b)->postJson("/api/tasks/$task->id/run", ['profile_id' => 1])->assertNotFound();
    }
}
