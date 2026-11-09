<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_dependencies', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->constrained('projects')->cascadeOnDelete();
            $t->foreignUuid('depends_on_project_id')->constrained('projects')->cascadeOnDelete();
            $t->string('note', 300)->nullable();
            $t->timestamps();
            $t->unique(['project_id', 'depends_on_project_id']);
            $t->index('depends_on_project_id');
        });
        DB::statement('ALTER TABLE project_dependencies ADD CONSTRAINT project_dependencies_no_self CHECK (project_id <> depends_on_project_id)');
    }

    public function down(): void
    {
        Schema::dropIfExists('project_dependencies');
    }
};
