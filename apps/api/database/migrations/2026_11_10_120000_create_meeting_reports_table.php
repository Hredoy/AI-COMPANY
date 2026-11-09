<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('meeting_reports', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('meeting_id')->unique()->constrained('meetings')->cascadeOnDelete();
            $t->string('status', 16)->default('draft');
            $t->text('summary')->default('');
            $t->jsonb('decisions')->nullable();
            $t->jsonb('action_items')->nullable();
            $t->text('raw')->nullable(); // what the facilitator actually said, kept even when it parsed
            $t->string('source', 10);
            $t->uuid('decided_by')->nullable();
            $t->timestampTz('decided_at')->nullable();
            $t->jsonb('created_task_ids')->nullable();
            $t->timestamps();
        });
        DB::statement("ALTER TABLE meeting_reports ADD CONSTRAINT meeting_reports_status_check CHECK (status IN ('draft','pending_approval','approved','rejected'))");
        DB::statement("ALTER TABLE meeting_reports ADD CONSTRAINT meeting_reports_source_check CHECK (source IN ('human','model','simulated'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('meeting_reports');
    }
};
