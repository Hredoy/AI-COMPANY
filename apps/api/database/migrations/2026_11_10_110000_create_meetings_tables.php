<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('meetings', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->constrained('projects');
            $t->string('title', 160);
            $t->text('goal');
            $t->unsignedSmallInteger('rounds')->default(2);
            $t->string('status', 10)->default('planned')->index();
            $t->unsignedInteger('current_turn')->default(0);
            $t->string('last_error', 300)->nullable();
            $t->uuid('speaking_employee_id')->nullable(); // who currently holds the floor (office shows them speaking)
            $t->uuid('created_by')->nullable();
            $t->timestampTz('started_at')->nullable();
            $t->timestampTz('ended_at')->nullable();
            $t->timestamps();
        });
        DB::statement("ALTER TABLE meetings ADD CONSTRAINT meetings_status_check CHECK (status IN ('planned','running','completed','cancelled'))");
        DB::statement('ALTER TABLE meetings ADD CONSTRAINT meetings_rounds_check CHECK (rounds BETWEEN 1 AND 5)');

        Schema::create('meeting_participants', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('meeting_id')->constrained('meetings')->cascadeOnDelete();
            $t->foreignUuid('employee_id')->constrained('employees');
            $t->unsignedSmallInteger('position');
            $t->unique(['meeting_id', 'employee_id']);
            $t->unique(['meeting_id', 'position']);
        });

        Schema::create('meeting_messages', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('meeting_id')->constrained('meetings')->cascadeOnDelete();
            $t->unsignedInteger('seq');
            $t->string('kind', 8)->default('turn');
            $t->unsignedSmallInteger('round')->nullable();
            $t->foreignUuid('employee_id')->constrained('employees');
            $t->text('body');
            $t->string('source', 10);
            $t->string('status', 6)->default('ok');
            $t->string('error', 300)->nullable();
            $t->unsignedInteger('cost_cents')->default(0);
            $t->timestampTz('created_at')->useCurrent();
            $t->unique(['meeting_id', 'seq']);
        });
        DB::statement("ALTER TABLE meeting_messages ADD CONSTRAINT meeting_messages_kind_check CHECK (kind IN ('turn','report'))");
        DB::statement("ALTER TABLE meeting_messages ADD CONSTRAINT meeting_messages_source_check CHECK (source IN ('human','model','simulated'))");
        DB::statement("ALTER TABLE meeting_messages ADD CONSTRAINT meeting_messages_status_check CHECK (status IN ('ok','failed'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('meeting_messages');
        Schema::dropIfExists('meeting_participants');
        Schema::dropIfExists('meetings');
    }
};
