<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('project_repositories', function (Blueprint $t) {
            $t->string('local_path', 500)->nullable(); // where the main checkout lives on the worker machine
        });

        Schema::create('agent_sessions', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('employee_id')->constrained('employees');
            $t->foreignUuid('project_id')->constrained('projects');
            $t->foreignUuid('repository_id')->constrained('project_repositories');
            $t->foreignUuid('worktree_lock_id')->nullable()->constrained('worktree_locks');
            $t->string('task_ref', 120);
            $t->string('idempotency_key', 160)->unique();
            $t->string('worktree_path', 500);
            $t->string('branch', 200);
            $t->string('status', 12)->default('starting')->index();
            $t->string('reason', 200)->nullable();
            $t->string('sdk_session_id', 200)->nullable();
            $t->unsignedBigInteger('budget_cap_cents')->nullable();
            $t->unsignedBigInteger('cost_cents')->default(0);
            $t->timestampTz('lease_expires_at')->nullable();
            $t->timestampTz('last_heartbeat_at')->nullable();
            $t->timestampTz('started_at')->nullable();
            $t->timestampTz('ended_at')->nullable();
            $t->timestamps();
        });
        DB::statement("ALTER TABLE agent_sessions ADD CONSTRAINT agent_sessions_status_check CHECK (status IN ('starting','running','waiting','blocked','completed','failed','interrupted','stopped'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('agent_sessions');
        Schema::table('project_repositories', fn (Blueprint $t) => $t->dropColumn('local_path'));
    }
};
