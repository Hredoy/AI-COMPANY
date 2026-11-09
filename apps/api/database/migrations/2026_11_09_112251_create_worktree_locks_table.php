<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('worktree_locks', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('repository_id')->constrained('project_repositories')->cascadeOnDelete();
            $t->string('path', 500);
            $t->string('path_key', 500); // normalised: lowercase, forward slashes, no trailing slash
            $t->foreignUuid('holder_employee_id')->constrained('employees');
            $t->string('session_ref', 120)->nullable();
            $t->timestampTz('acquired_at')->useCurrent();
            $t->timestampTz('released_at')->nullable();
            $t->index(['repository_id', 'released_at']);
        });
        // Final backstop: at most one live lock per repository+path, whatever the application does.
        DB::statement('CREATE UNIQUE INDEX worktree_locks_live_unique ON worktree_locks (repository_id, path_key) WHERE released_at IS NULL');
    }

    public function down(): void
    {
        Schema::dropIfExists('worktree_locks');
    }
};
