<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('code_files', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('repository_id')->constrained('project_repositories')->cascadeOnDelete();
            $t->string('path', 500);
            $t->string('language', 20);
            $t->unsignedInteger('bytes');
            $t->timestampTz('indexed_at');
            $t->unique(['repository_id', 'path']);
        });
        // Names and line numbers only: the index never stores source text.
        Schema::create('code_symbols', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('file_id')->constrained('code_files')->cascadeOnDelete();
            $t->string('name', 200);
            $t->string('kind', 12);
            $t->unsignedInteger('line');
        });
        DB::statement('CREATE INDEX code_symbols_name_lower ON code_symbols (lower(name))');
        DB::statement('CREATE INDEX code_symbols_file ON code_symbols (file_id)');
    }

    public function down(): void
    {
        Schema::dropIfExists('code_symbols');
        Schema::dropIfExists('code_files');
    }
};
