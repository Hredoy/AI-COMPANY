<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('projects', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('key', 12)->unique();
            $t->string('name', 160);
            $t->string('status', 12)->default('active')->index();
            $t->unsignedSmallInteger('priority')->default(3);
            $t->date('deadline')->nullable();
            $t->text('instructions')->nullable();
            $t->timestamps();
        });
        DB::statement("ALTER TABLE projects ADD CONSTRAINT projects_status_check CHECK (status IN ('active','paused','completed','archived'))");
        DB::statement('ALTER TABLE projects ADD CONSTRAINT projects_priority_check CHECK (priority BETWEEN 1 AND 5)');

        Schema::create('project_repositories', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->constrained('projects')->cascadeOnDelete();
            $t->string('provider', 20);
            $t->string('full_name', 200);
            $t->string('default_branch', 100)->default('main');
            $t->jsonb('protected_branches');
            $t->string('secret_ref', 120)->nullable(); // pointer into the credential store, never the secret
            $t->timestamps();
            $t->unique(['project_id', 'full_name']);
        });

        Schema::create('project_budgets', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->unique()->constrained('projects')->cascadeOnDelete();
            $t->unsignedBigInteger('limit_cents');
            $t->unsignedBigInteger('spent_cents')->default(0);
            $t->unsignedSmallInteger('alert_threshold_pct')->default(80);
            $t->unsignedSmallInteger('increase_threshold_pct')->default(10);
            $t->boolean('pause_on_exceed')->default(true);
            $t->boolean('alert_sent')->default(false);
            $t->timestamps();
        });

        Schema::create('project_environments', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->constrained('projects')->cascadeOnDelete();
            $t->string('name', 60);
            $t->string('kind', 12);
            $t->string('url', 300)->nullable();
            $t->boolean('requires_approval')->default(false);
            $t->timestamps();
            $t->unique(['project_id', 'name']);
        });
        DB::statement("ALTER TABLE project_environments ADD CONSTRAINT project_environments_kind_check CHECK (kind IN ('dev','staging','production'))");
        DB::statement("ALTER TABLE project_environments ADD CONSTRAINT project_environments_prod_approval_check CHECK (kind <> 'production' OR requires_approval)");
    }

    public function down(): void
    {
        Schema::dropIfExists('project_environments');
        Schema::dropIfExists('project_budgets');
        Schema::dropIfExists('project_repositories');
        Schema::dropIfExists('projects');
    }
};
