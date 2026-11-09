<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('tasks', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->constrained('projects');
            $t->string('plane_id', 64)->nullable();
            $t->string('origin', 12)->default('api');
            $t->string('title', 200);
            $t->text('description')->nullable();
            $t->string('task_class', 10)->default('coding');
            $t->string('status', 20)->default('created')->index();
            $t->unsignedSmallInteger('priority')->default(3);
            $t->text('plan')->nullable();
            $t->foreignUuid('assignee_employee_id')->nullable()->constrained('employees');
            $t->string('assignment_source', 10)->nullable();
            $t->unsignedInteger('assignment_no')->default(0);
            $t->string('last_failure', 300)->nullable();
            $t->string('plane_state', 80)->nullable();
            $t->string('fingerprint', 40)->nullable();
            $t->timestamps();
            $t->index(['project_id', 'status']);
            $t->index('assignee_employee_id');
        });
        DB::statement("ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK (status IN ('created','planned','assigned','running','blocked','in_review','qa','security_review','awaiting_approval','done','cancelled'))");
        DB::statement("ALTER TABLE tasks ADD CONSTRAINT tasks_class_check CHECK (task_class IN ('coding','qa'))");
        DB::statement('ALTER TABLE tasks ADD CONSTRAINT tasks_priority_check CHECK (priority BETWEEN 1 AND 5)');
        DB::statement('CREATE UNIQUE INDEX tasks_plane_unique ON tasks (project_id, plane_id) WHERE plane_id IS NOT NULL');

        Schema::create('task_events', function (Blueprint $t) {
            $t->id();
            $t->foreignUuid('task_id')->constrained('tasks')->cascadeOnDelete();
            $t->string('type', 30);
            $t->string('from_status', 20)->nullable();
            $t->string('to_status', 20)->nullable();
            $t->string('actor_type', 10);
            $t->string('actor_id', 64)->nullable();
            $t->jsonb('meta')->nullable();
            $t->timestampTz('created_at')->useCurrent();
            $t->index('task_id');
        });

        Schema::create('task_assignments', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('task_id')->constrained('tasks')->cascadeOnDelete();
            $t->unsignedInteger('no');
            $t->foreignUuid('employee_id')->constrained('employees');
            $t->string('source', 10);
            $t->string('assigned_by', 64)->nullable();
            $t->string('reason', 400)->nullable();
            $t->timestampTz('created_at')->useCurrent();
            $t->timestampTz('released_at')->nullable();
            $t->unique(['task_id', 'no']);
        });
        DB::statement("ALTER TABLE task_assignments ADD CONSTRAINT task_assignments_source_check CHECK (source IN ('ceo','manager','auto'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('task_assignments');
        Schema::dropIfExists('task_events');
        Schema::dropIfExists('tasks');
    }
};
