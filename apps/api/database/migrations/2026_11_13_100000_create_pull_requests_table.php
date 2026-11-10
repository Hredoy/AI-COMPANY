<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('pull_requests', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('task_id')->constrained('tasks')->cascadeOnDelete();
            $t->foreignUuid('repository_id')->constrained('project_repositories');
            $t->string('branch', 200);
            $t->string('base_branch', 100);
            $t->unsignedInteger('number')->nullable();
            $t->string('url', 500)->nullable();
            $t->string('head_sha', 64)->nullable();
            $t->string('status', 14)->default('open');
            $t->uuid('opened_by')->nullable();
            $t->uuid('merged_by')->nullable();
            $t->uuid('merge_approval_id')->nullable();
            $t->text('merge_error')->nullable();
            $t->string('source', 10);
            $t->timestamps();
            $t->index('task_id');
        });
        DB::statement("ALTER TABLE pull_requests ADD CONSTRAINT pull_requests_status_check CHECK (status IN ('open','merge_pending','merged','closed'))");
        DB::statement("ALTER TABLE pull_requests ADD CONSTRAINT pull_requests_source_check CHECK (source IN ('github','simulated'))");
        DB::statement("CREATE UNIQUE INDEX pull_requests_active_unique ON pull_requests (task_id, repository_id) WHERE status IN ('open','merge_pending')");
    }

    public function down(): void
    {
        Schema::dropIfExists('pull_requests');
    }
};
