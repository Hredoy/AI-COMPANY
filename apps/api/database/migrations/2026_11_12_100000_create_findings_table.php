<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('findings', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('task_id')->constrained('tasks')->cascadeOnDelete();
            $t->string('stage', 12);
            $t->string('severity', 10);
            $t->string('title', 160);
            $t->text('detail')->default('');
            $t->string('status', 10)->default('open');
            $t->string('source', 10);
            $t->string('reported_by', 64)->nullable();
            $t->timestampTz('fixed_at')->nullable();
            $t->uuid('waived_by')->nullable();
            $t->text('waive_reason')->nullable();
            $t->timestampTz('waived_at')->nullable();
            $t->timestamps();
            $t->index(['task_id', 'status']);
        });
        DB::statement("ALTER TABLE findings ADD CONSTRAINT findings_stage_check CHECK (stage IN ('qa','security'))");
        DB::statement("ALTER TABLE findings ADD CONSTRAINT findings_severity_check CHECK (severity IN ('critical','high','medium','low','info'))");
        DB::statement("ALTER TABLE findings ADD CONSTRAINT findings_status_check CHECK (status IN ('open','fixed','waived'))");
        DB::statement("ALTER TABLE findings ADD CONSTRAINT findings_source_check CHECK (source IN ('human','model','simulated'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('findings');
    }
};
