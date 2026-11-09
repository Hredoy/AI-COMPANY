<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('execution_logs', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('session_id')->constrained('agent_sessions')->cascadeOnDelete();
            $t->unsignedBigInteger('seq');
            $t->string('level', 10)->default('info');
            $t->text('message');
            $t->timestampTz('created_at')->useCurrent();
            $t->unique(['session_id', 'seq']);
        });

        Schema::create('execution_recovery_events', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('session_id')->constrained('agent_sessions')->cascadeOnDelete();
            $t->string('action', 20);
            $t->string('reason', 300)->nullable();
            $t->jsonb('details')->nullable();
            $t->timestampTz('created_at')->useCurrent();
            $t->index('session_id');
        });
        DB::statement("ALTER TABLE execution_recovery_events ADD CONSTRAINT execution_recovery_action_check CHECK (action IN ('lease_expired','resume','restart','reassign','fail'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('execution_recovery_events');
        Schema::dropIfExists('execution_logs');
    }
};
