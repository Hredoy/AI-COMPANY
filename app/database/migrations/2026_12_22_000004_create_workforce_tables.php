<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tasks', function (Blueprint $t) {
            // Two levels only: a task and its subtasks.
            $t->foreignId('parent_id')->nullable()->constrained('tasks');
            $t->string('role')->nullable();
            $t->string('team')->nullable(); // cto | coo
            $t->text('instruction')->nullable();
        });

        Schema::table('runs', fn (Blueprint $t) => $t->timestamp('recorded_at')->nullable());

        $table = fn (string $name, Closure $columns) => Schema::create($name, function (Blueprint $t) use ($columns) {
            $t->id();
            $t->foreignId('workspace_id')->constrained();
            $columns($t);
            $t->timestamps();
        });
        $table('actions', function (Blueprint $t) {
            $t->foreignId('task_id')->constrained();
            $t->string('type');
            $t->unsignedTinyInteger('level');
            // Stored as text so the exact bytes that were hashed and shown are the ones run.
            $t->text('arguments');
            $t->string('hash', 64);
            $t->text('reason')->nullable();
            $t->string('status'); // queued | waiting | running | done | failed | rejected | refused
            $t->text('result')->nullable();
            $t->timestamp('expires_at')->nullable();
            $t->timestamp('decided_at')->nullable();
        });
        $table('work_documents', function (Blueprint $t) {
            $t->foreignId('task_id')->nullable()->constrained();
            $t->string('name');
            $t->text('content');
        });

        foreach (['actions', 'work_documents'] as $name) {
            $match = "workspace_id = nullif(current_setting('app.workspace_id', true), '')::bigint";
            DB::statement("ALTER TABLE $name ENABLE ROW LEVEL SECURITY");
            DB::statement("ALTER TABLE $name FORCE ROW LEVEL SECURITY");
            DB::statement("CREATE POLICY workspace_isolation ON $name USING ($match) WITH CHECK ($match)");
        }
    }
};
