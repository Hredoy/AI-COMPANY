<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const TABLES = ['agents', 'run_profiles', 'tasks', 'runs', 'run_events', 'messages', 'audit_logs'];

    public function up(): void
    {
        $table = fn (string $name, Closure $columns) => Schema::create($name, function (Blueprint $t) use ($columns) {
            $t->id();
            $t->foreignId('workspace_id')->constrained();
            $columns($t);
            $t->timestamps();
        });

        $table('agents', function (Blueprint $t) {
            $t->string('key');
            $t->string('name');
            $t->text('instructions');
            $t->unique(['workspace_id', 'key']);
        });
        $table('run_profiles', function (Blueprint $t) {
            $t->string('name');
            $t->string('provider'); // codex | claude
            $t->boolean('is_default')->default(false);
            $t->unique(['workspace_id', 'name']);
        });
        $table('tasks', function (Blueprint $t) {
            $t->string('title');
            $t->text('request');
            $t->text('goal')->nullable();
            $t->text('success_test')->nullable();
            $t->string('priority')->nullable();
            $t->string('deadline')->nullable();
            $t->string('category')->nullable();
            $t->string('status')->default('queued');
            $t->text('result')->nullable();
        });
        $table('runs', function (Blueprint $t) {
            $t->foreignId('task_id')->constrained();
            $t->string('kind'); // intake | work
            $t->string('provider');
            $t->string('profile');
            $t->string('status')->default('queued')->index();
            $t->boolean('stop_requested')->default(false);
            $t->text('prompt');
            $t->text('output')->nullable();
            $t->text('error')->nullable();
            $t->unsignedInteger('tokens_in')->nullable();
            $t->unsignedInteger('tokens_out')->nullable();
            $t->timestamp('started_at')->nullable();
            $t->timestamp('heartbeat_at')->nullable();
            $t->timestamp('finished_at')->nullable();
        });
        $table('run_events', function (Blueprint $t) {
            $t->foreignId('run_id')->constrained()->index();
            $t->text('line');
        });
        $table('messages', function (Blueprint $t) {
            $t->foreignId('task_id')->nullable()->constrained();
            $t->string('role'); // user | jarvis
            $t->text('text');
        });
        $table('audit_logs', function (Blueprint $t) {
            $t->string('action');
            $t->jsonb('meta')->nullable();
        });

        // FORCE: the app role owns these tables, and owners skip RLS without it.
        foreach (self::TABLES as $name) {
            $match = "workspace_id = nullif(current_setting('app.workspace_id', true), '')::bigint";
            DB::statement("ALTER TABLE $name ENABLE ROW LEVEL SECURITY");
            DB::statement("ALTER TABLE $name FORCE ROW LEVEL SECURITY");
            DB::statement("CREATE POLICY workspace_isolation ON $name USING ($match) WITH CHECK ($match)");
        }
    }
};
