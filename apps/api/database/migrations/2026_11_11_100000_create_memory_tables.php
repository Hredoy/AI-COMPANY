<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('memory_records', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('dedupe_key')->nullable()->unique();
            $t->string('path')->unique();
            $t->string('kind', 16);
            $t->string('scope', 16);
            $t->string('scope_id')->nullable();
            $t->uuid('project_id')->nullable();
            $t->uuid('employee_id')->nullable();
            $t->string('status', 16);
            $t->string('title');
            $t->text('body');
            $t->smallInteger('confidence')->default(50);
            $t->jsonb('source_refs')->nullable();
            $t->string('created_by')->nullable();
            $t->char('content_hash', 64);
            $t->boolean('broken')->default(false);
            $t->uuid('approval_request_id')->nullable();
            $t->timestamps();
        });
        DB::statement("ALTER TABLE memory_records ADD COLUMN search tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(body,''))) STORED");
        DB::statement('CREATE INDEX memory_records_search_gin ON memory_records USING GIN (search)');
        DB::statement("ALTER TABLE memory_records ADD CONSTRAINT memory_records_kind_check CHECK (kind IN ('lesson','decision','outcome'))");
        DB::statement("ALTER TABLE memory_records ADD CONSTRAINT memory_records_scope_check CHECK (scope IN ('org','project','employee'))");
        DB::statement("ALTER TABLE memory_records ADD CONSTRAINT memory_records_status_check CHECK (status IN ('unreviewed','proposed','approved','rejected'))");

        Schema::create('memory_usages', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('memory_record_id')->constrained('memory_records')->cascadeOnDelete();
            $t->string('subject_type', 16);
            $t->uuid('subject_id');
            $t->uuid('employee_id');
            $t->timestampTz('created_at')->useCurrent();
            $t->index(['subject_type', 'subject_id']);
        });
        DB::statement("ALTER TABLE memory_usages ADD CONSTRAINT memory_usages_subject_type_check CHECK (subject_type IN ('task','meeting_turn'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('memory_usages');
        Schema::dropIfExists('memory_records');
    }
};
